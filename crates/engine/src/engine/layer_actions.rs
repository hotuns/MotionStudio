//! Observe named base actions before patches, so replacing the trigger's
//! binding inside its own layer cannot turn that layer on and off repeatedly.
use super::{action_condition, mapped_actions, press_competitions, Action, ActionState, Profile};
use crate::chord_wait::ChordWait;

#[derive(Default)]
pub(crate) struct Commands {
    pub cues: [crate::profile::LayerCue; 8],
    pub held: u8,
    pub on: u8,
    pub off: u8,
    pub toggle: u8,
    pub reset: bool,
}

struct Observed {
    cues: Vec<(u8, crate::profile::LayerCue)>,
    commands: Commands,
    holding: u8,
    shadowed_by: u8,
    index: usize,
    action: Action,
    inputs: Vec<String>,
    state: ActionState,
    fresh: bool,
}

#[derive(Default)]
pub(crate) struct LayerActions {
    watched: Vec<Observed>,
    chords: ChordWait,
}

impl LayerActions {
    pub fn new(profile: &Profile) -> Self {
        Self::compile(profile, profile, None)
    }

    pub fn scoped(resolved: &Profile, base: &Profile, owner: usize) -> Self {
        Self::compile(resolved, base, Some(owner))
    }

    fn compile(profile: &Profile, base: &Profile, owner: Option<usize>) -> Self {
        let ids: std::collections::HashSet<_> = profile.layers.iter()
            .flat_map(|layer| layer.input.split(['+', '|']))
            .filter_map(|part| part.trim().strip_prefix("action:"))
            .collect();
        if ids.is_empty() && !profile.actions.iter().any(|a| a.output.contains("layer:")) {
            return Self::default();
        }
        // Include competing bindings and chord supersets in arbitration, but
        // never instantiate another output graph or dispatch another report.
        let mut materialized;
        let profile = if profile.gamepad_bindings.is_none()
            && profile.virtual_gamepad != crate::profile::GamepadTarget::None
        {
            materialized = profile.clone();
            materialized.materialize_gamepad_bindings();
            &materialized
        } else {
            profile
        };
        let actions = mapped_actions(profile);
        let inputs: Vec<_> = actions.iter().map(action_condition).collect();
        let competitions = press_competitions(&actions, &inputs);
        let watched = actions.iter().enumerate().filter_map(|(index, action)| {
            if owner.is_some_and(|i| !base.layers[i].actions.contains(action)) { return None; }
            let mut commands = Commands::default();
            let mut watch = action.id.as_deref().is_some_and(|id| ids.contains(id));
            for (kind, id) in action.output.split('+').filter_map(|v| crate::layers::operation(v.trim())) {
                watch = true;
                if kind == "reset" { commands.reset = true; continue; }
                let target = base.layers.iter().position(|layer| layer.id == id)?;
                let bit = 1u8 << target;
                match kind {
                    "hold" => commands.held |= bit,
                    "toggle" => commands.toggle |= bit,
                    "on" => commands.on |= bit,
                    "off" => commands.off |= bit,
                    _ => unreachable!(),
                }
            }
            if !watch {
                return None;
            }
            let mut action = action.clone();
            // Turbo modulates an output, not the lifetime of its action.
            action.turbo_ms = None;
            let mut shadowed_by = 0;
            for (i, layer) in base.layers.iter().enumerate() {
                let same_input = |input: &str| crate::layers::input_key(input) == crate::layers::input_key(&action.input);
                if layer.disabled_inputs.iter().any(|input| same_input(input))
                    || match &layer.patch {
                        Some(patch) => action.id.as_ref().is_some_and(|id| patch.removed.contains(id)
                            || layer.actions.iter().any(|other| other.id.as_ref() == Some(id))),
                        None => layer.actions.iter().any(|other| same_input(&other.input)),
                    }
                { shadowed_by |= 1 << i; }
            }
            let cues = action.output.split('+').filter_map(|token| {
                let token = token.trim();
                let cue = action.layer_cues.get(token).copied().unwrap_or(crate::profile::LayerCue { haptic: action.haptic, show_name: false });
                if cue == Default::default() { return None; }
                let (kind, id) = crate::layers::operation(token)?;
                let mask = if kind == "reset" { u8::MAX } else {
                    1 << base.layers.iter().position(|layer| layer.id == id)?
                };
                Some((mask,cue))
            }).collect();
            Some(Observed { cues,
                shadowed_by,
                commands, holding: 0,
                index,
                action,
                inputs: inputs[index].iter().map(|s| (*s).to_owned()).collect(),
                state: ActionState { competition: competitions[index], ..Default::default() },
                fresh: false,
            })
        }).collect();
        Self { watched, chords: ChordWait::new(&actions) }
    }

    pub fn reset(&mut self) {
        self.chords.reset();
        for item in &mut self.watched {
            item.state = ActionState { competition: item.state.competition, ..Default::default() };
            item.holding = 0;
            item.fresh = false;
        }
    }

    pub fn is_empty(&self) -> bool {
        self.watched.is_empty()
    }

    pub fn sample(&mut self, now_ns: u64, edges: bool, value: &mut impl FnMut(&str, bool) -> f32, stack: &[usize], owner: Option<usize>, out: &mut Commands) {
        if self.watched.is_empty() { return; }
        let start = owner.map(|id| stack.iter().position(|i| *i == id).map(|pos| pos+1)).unwrap_or(Some(0));
        let enabled = start.is_some();
        let higher = stack[start.unwrap_or(stack.len())..].iter().fold(0u8, |mask, i| mask | (1u8 << i));
        self.chords.sample(now_ns, edges, |pin| value(pin, false));
        for item in &mut self.watched {
            let raw = item.inputs.iter().all(|input| value(input, false) > item.action.threshold);
            let disposition = self.chords.action(item.index);
            let state = &mut item.state;
            let serial = state.gate.activation_serial();
            let active = state.recognize(&item.action, raw && !disposition.rejected, raw,
                disposition, edges, now_ns);
            // Two distinct short pulses can overlap without a low report.
            item.fresh = !item.action.toggle && active && state.active
                && state.gate.activation_serial() != serial;
            let prior_hold = item.holding;
            let mut issued = 0;
            if !active || !enabled { item.holding = 0; }
            if enabled && item.shadowed_by & higher == 0 && active && (!state.active || item.fresh) {
                item.holding = item.commands.held;
                if edges {
                    issued = item.commands.on | item.commands.off | item.commands.toggle;
                    if item.commands.reset { issued = u8::MAX; }
                    out.on |= item.commands.on;
                    out.off |= item.commands.off;
                    out.toggle |= item.commands.toggle;
                    out.reset |= item.commands.reset;
                }
            }
            if edges {
                let touched = issued | (prior_hold ^ item.holding);
                for &(mask, cue) in &item.cues {
                    for (i, dest) in out.cues.iter_mut().enumerate() {
                        if touched & mask & (1 << i) != 0 {
                            dest.haptic = dest.haptic.max(cue.haptic);
                            dest.show_name |= cue.show_name;
                        }
                    }
                }
            }
            out.held |= item.holding;
            state.active = active;
            state.raw = raw;
        }
    }

    pub fn cancel_holds(&mut self, mask: u8) {
        for item in &mut self.watched { item.holding &= !mask; }
    }

    pub fn level(&self, id: &str) -> (bool, bool) {
        self.watched.iter().find(|w| w.action.id.as_deref() == Some(id))
            .map_or((false, false), |w| (w.state.active, w.fresh))
    }
}
