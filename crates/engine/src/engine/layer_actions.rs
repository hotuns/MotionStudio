//! Observe named base actions before patches, so replacing the trigger's
//! binding inside its own layer cannot turn that layer on and off repeatedly.
use super::{action_condition, mapped_actions, press_competitions, Action, ActionState, Profile};
use crate::chord_wait::ChordWait;

struct Observed {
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
        let ids: std::collections::HashSet<_> = profile.layers.iter()
            .flat_map(|layer| layer.input.split(['+', '|']))
            .filter_map(|part| part.trim().strip_prefix("action:"))
            .collect();
        if ids.is_empty() {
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
            if !ids.contains(action.id.as_deref()?) {
                return None;
            }
            let mut action = action.clone();
            // Turbo modulates an output, not the lifetime of its action.
            action.turbo_ms = None;
            Some(Observed {
                index,
                action,
                inputs: inputs[index].iter().map(|s| (*s).to_owned()).collect(),
                state: ActionState { competition: competitions[index], ..Default::default() },
                fresh: false,
            })
        }).collect();
        Self { watched, chords: ChordWait::new(&actions) }
    }

    pub fn is_empty(&self) -> bool {
        self.watched.is_empty()
    }

    pub fn sample(&mut self, now_ns: u64, edges: bool, mut value: impl FnMut(&str) -> f32) {
        self.chords.sample(now_ns, edges, &mut value);
        for item in &mut self.watched {
            let raw = item.inputs.iter().all(|input| value(input) > item.action.threshold);
            let disposition = self.chords.action(item.index);
            let state = &mut item.state;
            let serial = state.gate.activation_serial();
            let active = state.recognize(&item.action, raw && !disposition.rejected, raw,
                disposition, edges, now_ns);
            // Two distinct short pulses can overlap without a low report.
            item.fresh = !item.action.toggle && active && state.active
                && state.gate.activation_serial() != serial;
            state.active = active;
            state.raw = raw;
        }
    }

    pub fn level(&self, id: &str) -> (bool, bool) {
        self.watched.iter().find(|w| w.action.id.as_deref() == Some(id))
            .map_or((false, false), |w| (w.state.active, w.fresh))
    }
}
