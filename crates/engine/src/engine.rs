mod output_delay;
pub mod radial;
mod handoff;
pub(crate) mod layer_actions;
pub(crate) mod jsm;
mod gamepad_motion;
pub use handoff::PressHandoff;
pub use jsm::{preview_flick, preview_shaped_flick, FlickPreview};

use crate::profile::{
    input_pin, Action, GamepadTarget, GyroActivationMode, GyroOutput, Profile, StickRegion,
    StickZones, Trigger, AXES, BUTTON_PINS, DIRECTIONS, STICK_ZONE_PINS,
};
use crate::timing::{SampleClock, SampleTime, MAX_GAP_NS};
use crate::{
    gamepad_bindings as pad_binding,
    motion::{self, GameAngleMeasurement, MotionRuntime},
    motion_config::*,
};
use anyhow::{bail, Result};
use flexinput_core::{
    imu::{BUS_ACCEL_G, BUS_GYRO_DPS},
    PinMapExt, SigMap, Signal,
};
use flexinput_engine::{
    eval::{rws_rotation_mouse, sample_curve, PressCompetition, TickOutput, VectorResponseCurve},
    eval_graph_tick,
    graph::SinkTarget,
    NodeSnap, NodeState, ProcessingGraph,
};
use glam::{Vec2, Vec3};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeSet, HashMap};

use crate::controller_input::{NativeInput, StickDirections, SOURCE, TRIGGER_STAGE_PINS};
const ACTIONS: &str = "studio.actions";
const GYRO: &str = "studio.gyro";
const GYRO_AIM: &str = "aim_output";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StickPosition {
    pub region: StickRegion,
    pub inner_sector: Option<&'static str>,
    pub outer_sector: Option<&'static str>,
}

impl StickPosition {
    pub fn sector(self) -> Option<&'static str> {
        self.inner_sector.or(self.outer_sector)
    }

    fn pressed(self, side: usize, pin: &str) -> bool {
        self.region.input(side) == Some(pin) || self.sector() == Some(pin)
    }
}

fn zone_layout() -> flexinput_core::area::AreaLayout {
    use flexinput_core::area::{AreaLayout, Border};
    let mut layout = AreaLayout::circle_ways(4);
    // Reuse FlexInput's exact cuts and numbering on both sides of the blank band.
    layout.bands.insert(0, layout.bands[1].clone());
    layout.edges.insert(0, Border::hard(0.3));
    layout
}

fn stick_position(
    layout: &mut flexinput_core::area::AreaLayout,
    side: usize,
    value: Vec2,
    boundaries: [f32; 2],
) -> StickPosition {
    if value == Vec2::ZERO {
        return StickPosition::default();
    }
    layout.edges[0].pos = boundaries[0];
    layout.edges[1].pos = boundaries[1];
    let (band, cell) = layout.locate(value.x, value.y);
    // Native directional ids are 1, 3, 5, 7 (up, right, down, left).
    let direction = layout.bands[band].cells[cell] as usize / 2;
    let pins = &STICK_ZONE_PINS[side];
    match band {
        0 => StickPosition {
            region: StickRegion::Inner,
            inner_sector: Some(pins[6 + direction]),
            outer_sector: None,
        },
        2 => StickPosition {
            region: StickRegion::Outer,
            outer_sector: Some(pins[2 + direction]),
            inner_sector: None,
        },
        _ => StickPosition { region: StickRegion::Normal, ..Default::default() },
    }
}

#[derive(Serialize)]
pub struct ZonePreview {
    point: [f32; 2],
    output: [f32; 2],
    region: StickRegion,
    sector: Option<&'static str>,
}

/// Evaluate the unsaved draft off the mapping thread using the physical source calibration.
pub fn preview_stick_zones(
    zones: &StickZones,
    input: &crate::controller_input::InputConfig,
    deadzones: [f32; 2],
    axes: [f32; 4],
    previous: [StickRegion; 2],
    curves: &crate::stick_curves::StickCurves,
) -> [ZonePreview; 2] {
    use flexinput_engine::eval::{preview_stick, STICK_RADIAL_BUCKETS};
    let mut layout = zone_layout();
    std::array::from_fn(|i| {
        let (center, radial) = if i == 0 { (input.lstick_center, &input.lstick_radial) }
            else { (input.rstick_center, &input.rstick_radial) };
        let (calibrated, active) = preview_stick(
            Vec2::new(axes[i * 2], -axes[i * 2 + 1]), center.into(),
            radial.as_slice().try_into().unwrap_or(&[1.; STICK_RADIAL_BUCKETS]), deadzones[i],
        );
        let active = crate::stick_curves::DeadzoneShape::new(deadzones[i], input.square(i == 0)).apply(active);
        let position = stick_position(&mut layout, i, active, zones.boundaries(i, previous[i]));
        ZonePreview {
            point: [calibrated.x, -calibrated.y],
            output: crate::stick_curves::preview_output(if i == 0 { &curves.left } else { &curves.right }, active),
            region: position.region, sector: position.sector(),
        }
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum InputEvent {
    Button {
        time: SampleTime,
        index: u8,
        down: bool,
    },
    Axis {
        time: SampleTime,
        index: u8,
        value: i16,
    },
    Touch {
        time: SampleTime,
        pad: u8,
        finger: u8,
        active: bool,
        x: f32,
        y: f32,
        pressure: f32,
    },
    Gyro {
        time: SampleTime,
        value: [f32; 3],
    },
    Accel {
        time: SampleTime,
        value: [f32; 3],
    },
    Disconnected {
        time: SampleTime,
    },
}
impl InputEvent {
    pub fn time(&self) -> SampleTime {
        match *self {
            Self::Button { time, .. }
            | Self::Axis { time, .. }
            | Self::Touch { time, .. }
            | Self::Gyro { time, .. }
            | Self::Accel { time, .. }
            | Self::Disconnected { time } => time,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Frame {
    pub held: BTreeSet<String>,
    pub mouse_delta: [f64; 2],
    /// Horizontal/right and vertical/up scroll, in wheel detents.
    pub scroll: [i32; 2],
    pub pad: Option<PadState>,
    #[serde(skip)]
    pub imu: ImuState,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum ImuState {
    #[default]
    Off,
    Neutral,
    Sample(ImuSample),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ImuSample {
    /// Time of this gyro sample in the configured sample clock.
    pub timestamp_ns: u64,
    /// Calibrated FlexInput gyro basis: forward, right, down.
    pub gyro_dps: [f32; 3],
    /// Calibrated FlexInput acceleration basis: forward, left, up.
    pub accel_g: [f32; 3],
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PadState {
    pub buttons: u16,
    pub touchpad_click: bool,
    #[serde(default)]
    pub mic_mute: bool,
    #[serde(default)]
    pub touches: [Option<[i16; 2]>; 2],
    pub left_trigger_pressed: bool,
    pub right_trigger_pressed: bool,
    pub left_trigger: u8,
    pub right_trigger: u8,
    pub left_x: i16,
    pub left_y: i16,
    pub right_x: i16,
    pub right_y: i16,
}

pub fn axis_to_i16(value: f32) -> i16 {
    (value.clamp(-1.0, 1.0) * if value < 0.0 { 32768.0 } else { 32767.0 }).round() as i16
}

pub(crate) fn axis_from_i16(value: i16) -> f32 {
    f32::from(value) / if value < 0 { 32768.0 } else { 32767.0 }
}

impl PadState {
    pub fn set(&mut self, pin: &str, sig: Signal) {
        let f = sig.as_float();
        match pin {
            "left_stick_x" => self.left_x = axis_to_i16(f),
            "left_stick_y" => self.left_y = axis_to_i16(f),
            "right_stick_x" => self.right_x = axis_to_i16(f),
            "right_stick_y" => self.right_y = axis_to_i16(f),
            "btn_touchpad" => self.touchpad_click = sig.as_bool(),
            "btn_lt_dig" => self.left_trigger_pressed = sig.as_bool(),
            "btn_rt_dig" => self.right_trigger_pressed = sig.as_bool(),
            "left_trigger" => self.left_trigger = (f.clamp(0.0, 1.0) * 255.0).round() as u8,
            "right_trigger" => self.right_trigger = (f.clamp(0.0, 1.0) * 255.0).round() as u8,
            _ => {
                let bit = match pin {
                    "dpad_up" => 0x0001,
                    "dpad_down" => 0x0002,
                    "dpad_left" => 0x0004,
                    "dpad_right" => 0x0008,
                    "btn_start" => 0x0010,
                    "btn_back" => 0x0020,
                    "btn_ls" => 0x0040,
                    "btn_rs" => 0x0080,
                    "btn_lb" => 0x0100,
                    "btn_rb" => 0x0200,
                    "btn_guide" => 0x0400,
                    "btn_south" => 0x1000,
                    "btn_east" => 0x2000,
                    "btn_west" => 0x4000,
                    "btn_north" => 0x8000,
                    _ => return,
                };
                if sig.as_bool() {
                    self.buttons |= bit;
                } else {
                    self.buttons &= !bit;
                }
            }
        }
    }
}

pub(crate) fn node(id: usize, module: &str, outputs: usize) -> NodeSnap {
    static DESCRIPTORS: std::sync::OnceLock<
        HashMap<&'static str, flexinput_core::ModuleDescriptor>,
    > = std::sync::OnceLock::new();
    let descriptor = DESCRIPTORS
        .get_or_init(|| {
            flexinput_modules::all_modules()
                .into_iter()
                .map(|m| (m.descriptor.id, m.descriptor))
                .collect()
        })
        .get(module);
    NodeSnap {
        node_uid: id,
        module_id: module.into(),
        params: HashMap::new(),
        // Dynamic outlets (measurement etc.) may extend the base descriptor.
        n_outputs: descriptor.map_or(outputs, |d| outputs.max(d.outputs.len())),
        input_sources: vec![],
        device_id: None,
        output_pin_ids: descriptor.map_or_else(Vec::new, |d| {
            d.outputs.iter().map(|p| p.name.clone()).collect()
        }),
        aux_f32_override: None,
        sink_target: None,
        inline_subgraph: None,
    }
}
fn source(pins: Vec<String>, deadzone: f32) -> NodeSnap {
    let mut n = node(0, "device.source", pins.len());
    n.device_id = Some(SOURCE.into());
    n.output_pin_ids = pins;
    n.params.insert("deadzone".into(), json!(deadzone));
    n
}

pub(crate) struct GraphRunner {
    pub(crate) graph: ProcessingGraph,
    pub(crate) state: HashMap<usize, NodeState>,
    pub(crate) result: TickOutput,
}
impl GraphRunner {
    pub(crate) fn new(nodes: Vec<NodeSnap>) -> Self {
        let mut result = TickOutput::default();
        result.skip_display = true;
        Self {
            graph: ProcessingGraph::new(nodes),
            state: HashMap::new(),
            result,
        }
    }
    pub(crate) fn eval(&mut self, signals: &SigMap, dt: f32) {
        eval_graph_tick(&self.graph, &mut self.state, signals, dt, &mut self.result);
    }

    fn eval_with_stick_block(&mut self, signals: &mut SigMap, blocked: Option<Stick>, dt: f32) {
        let Some(stick) = blocked else {
            self.eval(signals, dt);
            return;
        };
        let (vector, directions) = match stick {
            Stick::Left => ("left_stick", &DIRECTIONS[..4]),
            Stick::Right => ("right_stick", &DIRECTIONS[4..]),
        };
        let [x, y] = pad_binding::stick_pins(stick);
        let pins = [
            vector,
            x,
            y,
            directions[0],
            directions[1],
            directions[2],
            directions[3],
        ];
        // Block the same pins as RWS, only for the mapping graph being evaluated.
        let original = pins.map(|pin| {
            signals.get_pin_mut(SOURCE, pin).map(|signal| {
                let original = *signal;
                *signal = original.zeroed();
                original
            })
        });
        self.eval(signals, dt);
        for (pin, signal) in pins.into_iter().zip(original) {
            if let Some(signal) = signal {
                signals.set_pin(SOURCE, pin, signal);
            }
        }
    }
}

fn button_condition(
    nodes: &mut Vec<NodeSnap>,
    pins: &[String],
    inputs: &[&str],
    threshold: f32,
) -> usize {
    let constant = nodes.len();
    let mut n = node(constant, "module.constant", 1);
    n.params.insert("value".into(), json!(threshold));
    nodes.push(n);
    let mut condition = None;
    for &input in inputs {
        let pin = input_pin(input).expect("validated input");
        let index = pins.iter().position(|p| p == pin).expect("source pin");
        let compare = nodes.len();
        let mut n = node(compare, "logic.greater_than", 1);
        n.input_sources = vec![Some((0, index)), Some((constant, 0))];
        nodes.push(n);
        condition = Some(if let Some(previous) = condition {
            let and = nodes.len();
            let mut n = node(and, "logic.and", 1);
            n.input_sources = vec![Some((previous, 0)), Some((compare, 0))];
            nodes.push(n);
            and
        } else {
            compare
        });
    }
    condition.expect("validated chord")
}

// Parse the validated outputs once per profile or layer, including handoffs.
// Trigger recognition and chord timing still run on every control event.
#[derive(Default)]
struct ActionPins {
    steps: Vec<ActionPins>,
    condition: String,
    raw: String,
    pad: Vec<(String, u8)>,
    keys: Vec<String>,
    wheel: Option<[i32; 2]>,
}

impl ActionPins {
    fn selected(&self, state: &ActionState) -> &Self {
        self.steps.get(state.cycle_step.unwrap_or_default() as usize).unwrap_or(self)
    }
    fn compile(actions: &[Action]) -> Vec<Self> {
        actions.iter().enumerate().map(|(i, action)| {
            let mut pins = Self {
                steps: Vec::new(),
                condition: i.to_string(),
                raw: format!("raw:{i}"),
                pad: Vec::new(),
                keys: Vec::new(),
                wheel: None,
            };
            for part in crate::bindings::action_outputs(&action.output).expect("validated action outputs") {
                let pins = if action.cycle {
                    pins.steps.push(Self::default());
                    pins.steps.last_mut().unwrap()
                } else { &mut pins };
                pins.add_output(part);
            }
            pins
        }).collect()
    }
    fn add_output(&mut self, part: &str) {
        if crate::layers::operation(part).is_some() { return; }
        if let Some((pin, depth)) = crate::bindings::pad_output_pin(part) {
            self.pad.push((pin.into(), depth));
        } else if let Some(delta) = crate::bindings::wheel_delta(part) {
            self.wheel = Some(delta);
        } else {
            self.keys.push(part.into());
        }
    }
    fn hold(&self, pad: &mut Option<PadState>, held: &mut BTreeSet<String>) {
        self.hold_pad(pad);
        held.extend(self.keys.iter().cloned());
    }
    fn hold_pad(&self, pad: &mut Option<PadState>) {
        if let Some(pad) = pad {
            // The frame starts with calibrated travel. Only active actions
            // contribute, so release reveals the remaining inputs immediately.
            for (pin, depth) in &self.pad {
                match pin.as_str() {
                    "left_trigger" => {
                        pad.left_trigger = pad.left_trigger.max(*depth);
                        pad.left_trigger_pressed = true;
                    }
                    "right_trigger" => {
                        pad.right_trigger = pad.right_trigger.max(*depth);
                        pad.right_trigger_pressed = true;
                    }
                    _ => pad.set(pin, Signal::Bool(true)),
                }
            }
        }
    }
}

fn mapped_actions(profile: &Profile) -> Vec<Action> {
    let mut actions = profile.actions.clone();
    if profile.virtual_gamepad != GamepadTarget::None {
        actions.extend(
            profile
                .gamepad_bindings
                .iter()
                .flatten()
                .filter(|binding| !binding.is_analog())
                .filter(|binding| {
                    binding.output != "touchpad"
                        || matches!(profile.virtual_gamepad, GamepadTarget::DualShock4 | GamepadTarget::DualSense)
                })
                .map(|binding| binding.action()),
        );
    }
    actions
}

fn action_condition(action: &Action) -> Vec<&str> {
    let mut chord = crate::bindings::input_chord(&action.input).expect("validated chord");
    chord.sort_unstable();
    chord
}

fn analog_condition(chord: &[&str]) -> bool {
    chord
        .iter()
        .any(|pin| AXES.contains(pin) || DIRECTIONS.contains(pin))
}

fn same_competitors(action: &Action, old: &[Action], new: &[Action]) -> bool {
    let input = action_condition(action);
    let chord_peers = |actions: &[Action]| {
        let mut peers: Vec<_> = actions
            .iter()
            .filter_map(|other| {
                let chord = action_condition(other);
                (chord.len() > input.len() && input.iter().all(|p| chord.contains(p))).then(|| {
                    (
                        chord.join("+"),
                        other.threshold.to_bits(),
                        other.chord_wait_ms,
                    )
                })
            })
            .collect();
        peers.sort();
        peers
    };
    if chord_peers(old) != chord_peers(new) {
        return false;
    }
    if action.allow_simultaneous {
        return true;
    }
    let chord = action_condition(action);
    let analog = analog_condition(&chord);
    let peer = |other: &&Action| {
        !other.allow_simultaneous
            && matches!(
                other.trigger,
                Trigger::Short | Trigger::Long | Trigger::Double
            )
            && (!analog || action.threshold == other.threshold)
            && action_condition(other) == chord
    };
    let old: Vec<_> = old.iter().filter(peer).collect();
    let mut new: Vec<_> = new.iter().filter(peer).collect();
    // Reordering rows preserves progress; changing a timed command cancels
    // the whole pending decision, even if its recognition window is unchanged.
    old.len() == new.len()
        && old.into_iter().all(|action| {
            if let Some(index) = new.iter().position(|other| *other == action) {
                new.swap_remove(index);
                true
            } else {
                false
            }
        })
}

// Validated analog destinations each have exactly one physical source. Keep
// those direct wires separate so a moving stick cannot invalidate unrelated
// button conditions. Thresholds, chords and directions remain graph inputs.
#[derive(Default)]
struct TravelCue {
    strength: crate::profile::CueStrength,
    threshold: f32,
    held: bool,
}
impl TravelCue {
    fn sample(&mut self, amount: f32, edges: bool, cue: &mut crate::profile::CueStrength) {
        let active = amount > if self.held { (self.threshold - 0.08).max(0.) } else { self.threshold };
        if edges && active && !self.held { *cue = (*cue).max(self.strength); }
        self.held = active;
    }
}
struct TriggerWire {
    cue: TravelCue,
    input: String,
    output: String,
    digital: &'static str,
    hold_back: crate::chord_wait::AnalogHoldBack,
}

// Only this graph is combinational. Physical calibration, trigger stages, press
// competition and action timers run outside it, including on unchanged ticks.
struct ControlGraph {
    stick_wires: Vec<(Stick, Stick, TravelCue)>,
    trigger_wires: Vec<TriggerWire>,
    repeats: Vec<usize>,
    runner: GraphRunner,
    inputs: Vec<(String, Option<Signal>)>,
    last_block: Option<Stick>,
    valid: bool,
}

impl ControlGraph {
    fn new(nodes: Vec<NodeSnap>, profile: &Profile, actions: &[Action]) -> Self {
        let mut stick_wires = Vec::new();
        let mut trigger_wires = Vec::new();
        if profile.virtual_gamepad != GamepadTarget::None {
            for binding in profile.gamepad_bindings.iter().flatten().filter(|b| b.is_analog()) {
                let input = binding.input.trim();
                let cue = TravelCue { strength: binding.haptic, threshold: binding.threshold, held: false };
                if let Some(output) = pad_binding::stick(&binding.output) {
                    stick_wires.push((pad_binding::stick(input).expect("validated stick"), output, cue));
                } else {
                    trigger_wires.push(TriggerWire { cue,
                        input: input.into(),
                        output: binding.output.clone(),
                        digital: pad_binding::trigger_button(&binding.output).expect("validated trigger"),
                        hold_back: Default::default(),
                    });
                }
            }
        }
        let repeats = actions.iter().enumerate()
            .filter_map(|(i, action)| action.repeat_ms.is_some().then_some(i))
            .collect();
        // The single source is node 0. Ignore unwired stick noise.
        let mut used = vec![false; nodes[0].output_pin_ids.len()];
        for node in &nodes {
            let wires = node.sink_target.iter().flat_map(|sink| sink.multi_sources.iter().flatten());
            for &(source, pin) in node.input_sources.iter().flatten().chain(wires) {
                if source == 0 {
                    used[pin] = true;
                }
            }
        }
        let inputs = nodes[0].output_pin_ids.iter().zip(used)
            .filter_map(|(pin, used)| used.then(|| (pin.clone(), None)))
            .collect();
        Self { stick_wires, trigger_wires, repeats, runner: GraphRunner::new(nodes), inputs, last_block: None, valid: false }
    }

    fn evaluate(&mut self, signals: &mut SigMap, blocked: Option<Stick>) {
        let mut changed = !self.valid || self.last_block != blocked;
        for (pin, previous) in &mut self.inputs {
            let value = signals.get_pin(SOURCE, pin).copied();
            changed |= value != *previous;
            *previous = value;
        }
        if changed {
            self.runner.eval_with_stick_block(signals, blocked, 0.);
            self.last_block = blocked;
            self.valid = true;
        }
    }
}

fn press_competitions(actions: &[Action], chords: &[Vec<&str>]) -> Vec<PressCompetition> {
    actions
        .iter()
        .zip(chords)
        .map(|(action, chord)| {
            let analog = analog_condition(chord);
            let mut competition = PressCompetition::default();
            for (other, _) in actions.iter().zip(chords).filter(|(other, inputs)| {
                *inputs == chord
                    && (!analog || action.threshold == other.threshold)
                    && (std::ptr::eq(action, *other)
                        || (!action.allow_simultaneous && !other.allow_simultaneous))
            }) {
                let ms = other.trigger_ms;
                match other.trigger {
                    Trigger::Short => {
                        competition.short_ms =
                            Some(competition.short_ms.map_or(ms, |old| old.max(ms)))
                    }
                    Trigger::Long => {
                        competition.long_ms =
                            Some(competition.long_ms.map_or(ms, |old| old.min(ms)))
                    }
                    Trigger::Double => {
                        competition.double_ms =
                            Some(competition.double_ms.map_or(ms, |old| old.max(ms)))
                    }
                    _ => {}
                }
            }
            competition
        })
        .collect()
}

fn controls(profile: &Profile, actions: &[Action]) -> (ControlGraph, Vec<PressCompetition>) {
    let pins: Vec<String> = BUTTON_PINS
        .iter()
        .chain(AXES)
        .chain(DIRECTIONS)
        .chain(STICK_ZONE_PINS.iter().flatten())
        .chain(crate::profile::TOUCH_PINS)
        .chain(&crate::touchpad::SWIPE_PINS)
        .chain(&crate::touchpad::zones::PINS)
        .chain(&crate::touchpad::steam::PINS)
        .chain(&TRIGGER_STAGE_PINS)
        .map(|p| p.to_string())
        .collect();
    let mut nodes = vec![source(pins.clone(), 0.)];
    let chords: Vec<_> = actions.iter().map(action_condition).collect();
    let competitions = press_competitions(actions, &chords);
    let conditions: Vec<_> = actions
        .iter()
        .zip(&chords)
        .map(|(action, inputs)| button_condition(&mut nodes, &pins, inputs, action.threshold))
        .collect();
    let mut action_pins = vec![];
    let mut action_sources = vec![];
    for (i, condition) in conditions.iter().enumerate() {
        action_pins.extend([format!("{i}"), format!("raw:{i}")]);
        action_sources.extend([vec![(*condition, 0)], vec![(*condition, 0)]]);
    }
    if !action_pins.is_empty() {
        let mut n = node(nodes.len(), "device.sink", 0);
        n.sink_target = Some(SinkTarget {
            device_id: ACTIONS.into(),
            pin_ids: action_pins,
            multi_sources: action_sources,
            ..Default::default()
        });
        nodes.push(n);
    }
    (ControlGraph::new(nodes, profile, actions), competitions)
}

fn gyro_graph(profile: &Profile) -> GraphRunner {
    let mut rws = node(1, "processing.rws", 5);
    rws.input_sources = vec![Some((0, 0)), Some((0, 1))];
    rws.params = HashMap::from([
        ("scale".into(), json!(profile.gyro.counts_per_degree)),
        ("rws".into(), json!(profile.gyro.sensitivity)),
        ("gyro_vh_ratio".into(), json!(profile.gyro.vertical_ratio)),
        (
            "stick_out_dps".into(),
            json!(profile.gyro.stick_full_scale_dps),
        ),
        ("flick_enabled".into(), json!(false)),
        ("stick_aim_enabled".into(), json!(false)),
    ]);
    let mut sink = node(2, "device.sink", 0);
    sink.sink_target = Some(SinkTarget {
        device_id: GYRO.into(),
        pin_ids: vec![GYRO_AIM.into(), "measured".into(), "peak".into()],
        multi_sources: vec![
            vec![(
                1,
                usize::from(profile.gyro.output == GyroOutput::RightStick),
            )],
            vec![(1, 3)],
            vec![(1, 4)],
        ],
        ..Default::default()
    });
    GraphRunner::new(vec![
        source(vec!["aim_rate".into(), "calibration_stick".into()], 0.0),
        rws,
        sink,
    ])
}

/// Simple Studio profiles are compiled into FlexInput graphs, never a GUI canvas.
/// The controls graph evaluates edges; the gyro graph runs once per new sample.
/// Buttons and idle wakeups cannot integrate an old gyro again.
pub struct Engine {
    radial: radial::State,
    pub profile: Profile,
    pub clock: SampleClock,
    pub frame: Frame,
    pub gyro_events: u64,
    pub invalid_values: u64,
    pub mouse_total: [f64; 2],
    pub bias_rad_s: [f32; 3],
    pub sensor_calibration: SensorCalibration,
    pub motion: MotionRuntime,
    signals: SigMap,
    raw_signals: SigMap,
    input: NativeInput,
    base_input: Option<NativeInput>,
    action_pins: Vec<ActionPins>,
    stick_mouse: StickMouseRate,
    source_has_mic_button: bool,
    touchpad: crate::touchpad::NativeTouchpad,
    gyro_signals: SigMap,
    controls: ControlGraph,
    gyro: GraphRunner,
    jsm: Box<jsm::JsmAim>,
    active: bool,
    last_paused: bool,
    activation_pressed: bool,
    gyro_latched: bool,
    physical_pad: Option<PadState>,
    pad_curves: crate::stick_curves::PadCurves,
    /// Compiled shape of the active profile's `stick_curves.left`, read by the
    /// counter-steer boost. Rebuilt with `pad_curves` on profile/layer changes.
    left_opposite_curve: crate::stick_curves::CurveShape,
    gyro_stick: Vec2,
    last_stick_gyro_ns: Option<u64>,
    mouse_gyro_enabled_at: Option<u64>,
    accel: Option<(u64, Vec3)>,
    binding_states: Vec<BindingState>,
    motion_held: BTreeSet<String>,
    motion_pad: Vec<(String, f32)>,
    controls_held: BTreeSet<String>,
    keys_dirty: bool,
    held_revision: u64,
    pending_wheel: bool,
    mapped_actions: Vec<Action>,
    action_states: Vec<ActionState>,
    chord_wait: crate::chord_wait::ChordWait,
    pub pending_haptic: crate::profile::CueStrength,
    action_time_ns: u64,
    rotated_stick: Option<(Stick, Vec2)>,
    turn_stick: f32,
    flick_snapshot_blocked: bool,
    /// SDL timestamp and changed axes of the selected stick's open report.
    flick_axis_packet: Option<(u64, u8)>,
    turn_held: Vec<bool>,
    turns: Vec<PendingTurn>,
    turn_stick_owed: f32,
    measuring: Option<String>,
    trial_scale: Option<f32>,
    measurement_scale: Option<f32>,
    raw_sticks: [Vec2; 2],
    zone_layout: flexinput_core::area::AreaLayout,
    base_zone_settings: StickZones,
    positions: [StickPosition; 2],
    base_positions: [StickPosition; 2],
    stick_time: f64,
    handoff_blocked: BTreeSet<String>,
}
#[derive(Default)]
struct BindingState {
    pressed: bool,
    latched: bool,
    phase: f32,
    emitting: bool,
}
#[derive(Default)]
struct ActionState {
    delay: Option<Box<output_delay::OutputDelay>>,
    cycle_step: Option<u32>,
    raw: bool,
    active: bool,
    repeat_armed: bool,
    elapsed: f32,
    gate: flexinput_engine::eval::PressGate,
    latch: flexinput_engine::eval::SwitchLatch,
    turbo_gate: flexinput_engine::eval::PressGate,
    cue_serial: u64,
    latch_serial: u64,
    reason: &'static str,
    hold_back: flexinput_engine::eval::OutputHoldBack,
    competition: PressCompetition,
    blocked: bool,
    pending_scroll: [i32; 2],
}
impl ActionState {
    fn output_serial(&self) -> u64 {
        self.delay.as_ref().map_or_else(|| self.gate.activation_serial(), |d| d.serial)
    }

    // Both output bindings and layer observers use exactly the same recognizer.
    fn recognize(
        &mut self,
        action: &Action,
        condition: bool,
        raw: bool,
        disposition: crate::chord_wait::Disposition,
        allow_toggle: bool,
        now_ns: u64,
    ) -> bool {
        if disposition.consumed {
            self.delay = None;
            self.gate = Default::default();
            self.hold_back = Default::default();
            self.latch = Default::default();
            self.latch_serial = 0;
            self.cue_serial = 0;
            self.turbo_gate = Default::default();
            self.reason = "consumed";
            // Suppress this release, but clear the baseline immediately.
            // FIFO release/repress edges need not have an idle tick between them.
            self.blocked = raw;
            self.active = false;
            self.repeat_armed = false;
            self.pending_scroll = [0; 2];
            self.raw = raw;
            return false;
        }
        let delayed = action.start_delay_ms != 0 || action.end_delay_ms != 0;
        let immediate =
            !delayed && !action.cycle && !action.toggle && action.trigger == Trigger::Down && self.competition.is_empty();
        if !immediate && raw && (!allow_toggle || !condition) {
            self.blocked = true;
        }
        let active = if self.blocked {
            if !raw {
                self.blocked = false;
                self.gate = Default::default();
                self.latch_serial = 0;
                self.cue_serial = 0;
            }
            false
        } else {
            self.gate.sample_at(
                condition,
                action.trigger.as_str(),
                action.trigger_ms,
                action.toggle || action.sustain,
                if action.toggle || delayed { None } else { action.turbo_ms },
                self.competition,
                now_ns,
            )
        };
        let active = self.hold_back.sample_at(active, disposition.waiting, now_ns);
        let active = if action.toggle {
            let serial = self.gate.activation_serial();
            if allow_toggle && active && serial != self.latch_serial {
                self.latch.sample(false);
                self.latch.sample(true);
                self.latch_serial = serial;
            }
            self.latch.active()
        } else {
            active
        };
        let active = if delayed {
            if !allow_toggle || self.blocked {
                self.delay = None;
                false
            } else {
                self.delay.get_or_insert_with(Default::default)
                    .sample(action, active, self.gate.activation_serial(), now_ns)
            }
        } else {
            active
        };
        let active = if action.toggle || (delayed && action.turbo_ms.is_some()) {
            self.turbo_gate.sample_at(
                active,
                "down",
                action.trigger_ms,
                true,
                action.turbo_ms,
                PressCompetition::default(),
                now_ns,
            )
        } else {
            active
        };
        self.reason = if self.blocked {
            "blocked"
        } else if disposition.waiting {
            "waiting_chord"
        } else if self.delay.as_ref().is_some_and(|d| d.waiting()) {
            "waiting_start"
        } else if self.delay.as_ref().is_some_and(|d| d.releasing()) {
            "waiting_end"
        } else if action.toggle && self.latch.active() {
            "latched"
        } else if active {
            "active"
        } else {
            self.gate
                .pending_reason(self.competition)
                .unwrap_or("idle")
        };
        active
    }
}

struct PendingTurn {
    degrees: f32,
    seconds: f32,
    output: AimOutput,
}

// Legacy exponent is configuration converted to an upstream vector-response
// curve. The original RWS integrates its output; Studio owns no mouse filter.
struct StickMouseRate {
    curve: VectorResponseCurve,
    params: HashMap<String, serde_json::Value>,
    state: Box<NodeState>,
}
impl StickMouseRate {
    fn new(profile: &Profile) -> Self {
        let m = &profile.stick_mouse;
        Self {
            curve: VectorResponseCurve::from_params(&HashMap::from([
                ("points".into(), json!(m.response_table())),
            ])),
            params: HashMap::from([
                ("scale".into(), json!(m.speed / BUS_GYRO_DPS)),
                ("rws".into(), json!(1.)),
                ("flick_enabled".into(), json!(false)),
                ("stick_aim_enabled".into(), json!(false)),
            ]),
            state: Default::default(),
        }
    }
    fn tick(&mut self, stick: Vec2, dt: f32) -> Vec2 {
        rws_rotation_mouse(self.curve.apply(stick), &mut self.state, &self.params, dt)
    }
}
impl Engine {
    /// Bounded UI snapshot, built at status cadence instead of per input sample.
    pub fn mapping_status(&self) -> Vec<crate::protocol::MappingStatus> {
        self.mapped_actions
            .iter()
            .zip(&self.action_states)
            .map(|(action, state)| crate::protocol::MappingStatus {
                name: action.name.clone(),
                input: action.input.clone(),
                output: if action.cycle {
                    action.output.split('+').nth(state.cycle_step.unwrap_or_default() as usize).unwrap_or_default().trim().into()
                } else { action.output.clone() },
                trigger: action.trigger,
                active: state.active,
                latched: state.latch.active(),
                reason: if state.reason.is_empty() {
                    "idle"
                } else {
                    state.reason
                }
                .into(),
            })
            .collect()
    }
    fn needs_base_input(profile: &Profile) -> bool {
        profile.layers.iter().any(|layer| {
            ["input", "stick_deadzone", "stick_rebound_ms", "trigger_stages"]
                .iter()
                .any(|key| layer.settings.contains_key(*key))
        })
    }
    pub fn new(profile: Profile) -> Result<Self> {
        let separate = Self::needs_base_input(&profile);
        Self::build(profile, separate)
    }
    pub fn from_base_profile(base: &Profile) -> Result<Self> {
        // Layer resolution strips the layer definitions. Inspect the original
        // profile so both filter histories are seeded before the first edge.
        Self::build(crate::layers::resolve(base, &[])?, Self::needs_base_input(base))
    }
    fn build(mut profile: Profile, separate: bool) -> Result<Self> {
        profile.materialize_gamepad_bindings();
        profile.validate()?;
        let mut signals = SigMap::default();
        for pin in BUTTON_PINS {
            signals.set_pin(SOURCE, pin, Signal::Bool(false));
        }
        // Direction and zone pins are derived after physical calibration.
        for pin in AXES {
            signals.set_pin(SOURCE, pin, Signal::Float(0.0));
        }
        for stick in ["left_stick", "right_stick"] {
            signals.set_pin(SOURCE, stick, Signal::Vec2(Vec2::ZERO));
        }
        let raw_signals = signals.clone();
        let mapped_actions = mapped_actions(&profile);
        let (controls, competitions) = controls(&profile, &mapped_actions);
        let mut this = Self {
            radial: Default::default(),
            input: NativeInput::new(&profile),
            base_input: separate.then(|| NativeInput::new(&profile)),
            action_pins: ActionPins::compile(&mapped_actions),
            stick_mouse: StickMouseRate::new(&profile),
            source_has_mic_button: false,
            touchpad: crate::touchpad::NativeTouchpad::new(profile.touchpad.clone()),
            raw_signals,
            controls,
            chord_wait: crate::chord_wait::ChordWait::new(&mapped_actions),
            mapped_actions,
            action_states: competitions
                .into_iter()
                .map(|competition| ActionState {
                    competition,
                    ..Default::default()
                })
                .collect(),
            pending_haptic: Default::default(),
            action_time_ns: 0,
            gyro: gyro_graph(&profile),
            jsm: Box::new(jsm::JsmAim::new(&profile.gyro, profile.input.deadzone(&profile, profile.gyro.motion.flick.stick == Stick::Left))),
            motion: MotionRuntime::new(&profile.gyro)?,
            sensor_calibration: SensorCalibration::default(),
            binding_states: (0..profile.gyro.motion.bindings.len())
                .map(|_| BindingState::default())
                .collect(),
            turn_held: vec![false; profile.gyro.motion.turns.len()],
            clock: SampleClock::new(profile.gyro.timestamp_source),
            frame: Frame::default(),
            physical_pad: (profile.virtual_gamepad != GamepadTarget::None).then(PadState::default),
            pad_curves: crate::stick_curves::PadCurves::new(&profile),
            left_opposite_curve: crate::stick_curves::CurveShape::new(&profile.stick_curves.left),
            base_zone_settings: profile.stick_zones.clone(),
            profile,
            signals,
            gyro_signals: SigMap::default(),
            active: false,
            last_paused: false,
            activation_pressed: false,
            gyro_latched: false,
            gyro_events: 0,
            invalid_values: 0,
            mouse_total: [0.0; 2],
            bias_rad_s: [0.0; 3],
            gyro_stick: Vec2::ZERO,
            last_stick_gyro_ns: None,
            mouse_gyro_enabled_at: None,
            accel: None,
            motion_held: BTreeSet::new(),
            motion_pad: vec![],
            controls_held: BTreeSet::new(),
            keys_dirty: true,
            held_revision: 0,
            pending_wheel: false,
            rotated_stick: None,
            turn_stick: 0.,
            flick_snapshot_blocked: false,
            flick_axis_packet: None,
            turns: vec![],
            turn_stick_owed: 0.0,
            measuring: None,
            trial_scale: None,
            measurement_scale: None,
            raw_sticks: [Vec2::ZERO; 2],
            stick_time: 0.,
            handoff_blocked: BTreeSet::new(),
            zone_layout: zone_layout(),
            positions: Default::default(),
            base_positions: Default::default(),
        };
        this.refresh_sticks(0., false);
        this.eval_controls(false, 0);
        Ok(this)
    }
    pub fn graph_node_count(&self) -> usize {
        self.controls.runner.graph.nodes.len() + self.gyro.graph.nodes.len()
    }
    /// Layer changes keep the sample clock, input bus, untouched activators,
    /// pending turns and motion filters. The caller keeps the same dispatcher.
    pub fn apply_layer(&mut self, mut profile: Profile) -> Result<()> {
        profile.materialize_gamepad_bindings();
        profile.validate()?;
        self.apply_prepared_layer(profile)
    }

    pub(crate) fn apply_prepared_layer(&mut self, profile: Profile) -> Result<()> {
        let touch_changed = profile.touchpad != self.profile.touchpad;
        if profile.virtual_gamepad != self.profile.virtual_gamepad {
            bail!("配置层不能改变虚拟输出设备");
        }
        self.motion
            .custom_filters
            .reconfigure(&profile.gyro.motion.custom_filters)?;
        if touch_changed {
            self.touchpad.configure(profile.touchpad.clone());
        }
        let flick_was_active = self.flick_active();
        let flick_source_changed = NativeInput::stick_transform_changed(
            &self.profile, &profile, profile.gyro.motion.flick.stick == Stick::Left,
        );
        let input_changed =
            profile.input.parameters(&profile) != self.profile.input.parameters(&self.profile)
                || profile.trigger_stages != self.profile.trigger_stages;
        if input_changed {
            // Optional native pins disappear when leaving a digital-trigger layer.
            self.signals.remove_pin(SOURCE, "btn_lt_dig");
            self.signals.remove_pin(SOURCE, "btn_rt_dig");
            if self.base_input.is_some() {
                self.input.configure(&profile);
            } else {
                // Ad-hoc layer outside the original profile. Preserve the
                // existing physical history for base activation thresholds.
                self.base_input = Some(std::mem::replace(&mut self.input, NativeInput::new(&profile)));
            }
        }
        if serde_json::to_value(&profile.stick_mouse)?
            != serde_json::to_value(&self.profile.stick_mouse)?
        {
            self.stick_mouse = StickMouseRate::new(&profile);
        }
        let directions_changed = [
            profile.input.lstick_directions != self.profile.input.lstick_directions
                || (profile.input.lstick_directions == StickDirections::EightWay
                    && profile.input.lstick_overlap_degrees
                        != self.profile.input.lstick_overlap_degrees),
            profile.input.rstick_directions != self.profile.input.rstick_directions
                || (profile.input.rstick_directions == StickDirections::EightWay
                    && profile.input.rstick_overlap_degrees
                        != self.profile.input.rstick_overlap_degrees),
        ];
        if profile.stick_curves != self.profile.stick_curves
            || profile.gamepad_bindings != self.profile.gamepad_bindings
        {
            if profile.stick_curves.left != self.profile.stick_curves.left {
                self.left_opposite_curve = crate::stick_curves::CurveShape::new(&profile.stick_curves.left);
            }
            let next = crate::stick_curves::PadCurves::new(&profile);
            if self.pad_curves.right_changed(&next) {
                // Drop the previous carrier without resetting the active IMU filters.
                self.jsm.right = None;
            }
            self.pad_curves = next;
        }
        let controls_changed = profile.actions != self.profile.actions
            || profile.stick_deadzone != self.profile.stick_deadzone
            || profile.gamepad_bindings != self.profile.gamepad_bindings
            || directions_changed.iter().any(|changed| *changed);
        if controls_changed {
            let actions = mapped_actions(&profile);
            let (controls, competitions) = controls(&profile, &actions);
            let mut old_states: Vec<_> = std::mem::take(&mut self.action_states)
                .into_iter()
                .map(Some)
                .collect();
            self.frame.scroll = [0; 2];
            self.action_states = actions
                .iter()
                .zip(competitions)
                .map(|(action, competition)| {
                    let previous = self
                        .mapped_actions
                        .iter()
                        .enumerate()
                        .find(|(i, old)| *old == action && old_states[*i].is_some())
                        .map(|(i, _)| i);
                    let geometry_changed =
                        ["left", "right"]
                            .iter()
                            .zip(directions_changed)
                            .any(|(side, changed)| {
                                changed
                                    && action.input.split('+').any(|part| {
                                        part.trim()
                                            .strip_prefix(&format!("{side}_stick_"))
                                            .is_some_and(|suffix| {
                                                matches!(suffix, "left" | "right" | "up" | "down")
                                            })
                                    })
                            });
                    if let Some(index) = previous.filter(|&index| {
                        !geometry_changed
                            && old_states[index].as_ref().unwrap().competition == competition
                            && same_competitors(action, &self.mapped_actions, &actions)
                    }) {
                        let state = old_states[index].take().unwrap();
                        for (value, delta) in self.frame.scroll.iter_mut().zip(state.pending_scroll)
                        {
                            *value += delta;
                        }
                        state
                    } else {
                        ActionState {
                            raw: true,
                            active: true,
                            blocked: action.toggle || action.trigger != Trigger::Down
                                || action.start_delay_ms != 0 || action.end_delay_ms != 0
                                || action.turbo_ms.is_some()
                                || !competition.is_empty()
                                || previous.is_some_and(|i| {
                                    !old_states[i].as_ref().unwrap().competition.is_empty()
                                }),
                            competition,
                            ..Default::default()
                        }
                    }
                })
                .collect();
            self.chord_wait.reconfigure(&actions);
            self.controls = controls;
            self.keys_dirty = true;
            self.action_pins = ActionPins::compile(&actions);
            self.mapped_actions = actions;
        }
        let gyro_clock_changed = std::mem::discriminant(&profile.gyro.timestamp_source)
            != std::mem::discriminant(&self.profile.gyro.timestamp_source);
        let pointer_mode_changed = profile.gyro.uses_jsm_aim() != self.profile.gyro.uses_jsm_aim();
        if pointer_mode_changed {
            self.clear_gyro_motion();
            self.clock.reset();
        }
        self.jsm.configure(&profile.gyro, profile.input.deadzone(&profile, profile.gyro.motion.flick.stick == Stick::Left));
        if gyro_clock_changed {
            self.jsm.clear_gyro();
            self.clock = self.clock.reconfigured(profile.gyro.timestamp_source);
        }
        let motion = serde_json::to_value(&profile.gyro.motion)?;
        let previous_motion = serde_json::to_value(&self.profile.gyro.motion)?;
        let gyro_enabled_changed = profile.gyro.enabled != self.profile.gyro.enabled;
        let gyro_disabled = gyro_enabled_changed && !profile.gyro.enabled;
        let builtin_changed = motion.as_object().unwrap().iter().any(|(key, value)| {
            !matches!(
                key.as_str(),
                "flick" | "bindings" | "turns" | "custom_filters"
            ) && previous_motion.get(key.as_str()) != Some(value)
        });
        if builtin_changed {
            self.motion.rebuild_builtin(&profile.gyro);
        }
        if motion["bindings"] != previous_motion["bindings"] || gyro_disabled {
            self.binding_states = (0..profile.gyro.motion.bindings.len())
                .map(|_| BindingState::default())
                .collect();
            self.motion_held.clear();
            self.motion_pad.clear();
        }
        if motion["turns"] != previous_motion["turns"] || gyro_disabled {
            self.clear_turn_output();
        }
        let flick_changed = motion["flick"] != previous_motion["flick"];
        if profile.gyro.motion.mode != self.profile.gyro.motion.mode || gyro_disabled {
            self.gyro.state.clear();
            self.gyro_stick = Vec2::ZERO;
            self.rotated_stick = None;
        }
        if profile.gyro.activation != self.profile.gyro.activation
            || profile.gyro.activation_mode != self.profile.gyro.activation_mode
        {
            self.activation_pressed = false;
            self.gyro_latched = false;
        }
        let gyro_output_changed = profile.gyro.output != self.profile.gyro.output;
        if gyro_disabled || gyro_output_changed {
            self.frame.imu = ImuState::Off;
        } else if profile.gyro.uses_sensor_passthrough()
            && (gyro_clock_changed
                || profile.gyro.ds4_imu_filter != self.profile.gyro.ds4_imu_filter
                || (profile.gyro.ds4_imu_filter.use_custom_filters
                    && motion["custom_filters"] != previous_motion["custom_filters"]))
        {
            self.motion.reset_filters();
            self.frame.imu = ImuState::Neutral;
        }
        if gyro_output_changed {
            if profile.gyro.uses_sensor_passthrough() || self.profile.gyro.uses_sensor_passthrough() {
                self.clear_gyro_motion();
                self.clock.reset();
            }
            self.gyro = gyro_graph(&profile);
            self.gyro_stick = Vec2::ZERO;
        } else {
            for (key, value) in [
                ("scale", profile.gyro.counts_per_degree),
                ("rws", profile.gyro.sensitivity),
                ("gyro_vh_ratio", profile.gyro.vertical_ratio),
                ("stick_out_dps", profile.gyro.stick_full_scale_dps),
            ] {
                self.gyro.graph.nodes[1]
                    .params
                    .insert(key.into(), json!(value));
            }
        }
        if self.profile.radial_menus != profile.radial_menus {
            self.cancel_radial();
            self.radial = Default::default();
        }
        self.profile = profile;
        self.refresh_sticks(self.stick_time, true);
        // A new threshold or input geometry is not a physical button edge.
        self.activation_pressed = self.gyro_activation_pressed();
        self.turn_held = self
            .profile
            .gyro
            .motion
            .turns
            .iter()
            .map(|turn| self.input_value(&turn.input) > self.profile.gyro.activation_threshold)
            .collect();
        if pointer_mode_changed || flick_changed
            || (gyro_enabled_changed && !self.profile.gyro.motion.flick.standalone)
            || gyro_output_changed
            || flick_source_changed
            // Recalibration may cross a hold/pause threshold without a physical edge.
            || (input_changed && flick_was_active != self.flick_active())
        {
            self.clear_flick_output();
            let flick = &self.profile.gyro.motion.flick;
            self.flick_snapshot_blocked =
                flick.enabled && self.stick_value_radial(flick.stick).length() >= self.jsm.flick_threshold();
        }
        let pending = self.pending_haptic;
        self.eval_controls(true, self.action_time_ns);
        self.pending_haptic = pending;
        let guard = &self.profile.gyro.motion.button_stability;
        if guard.enabled {
            let mut levels = [0.; 8];
            for (value, key) in levels.iter_mut().zip(&guard.inputs) {
                *value = self.input_value(key);
            }
            self.jsm.guard_buttons(levels, 0, false);
        }
        if touch_changed {
            self.advance_touch((self.stick_time * 1e9) as u64, true);
        }
        Ok(())
    }
    fn passes_touch(&self) -> bool {
        self.touchpad.settings().is_none() && self.profile.virtual_gamepad == GamepadTarget::DualSense && self.profile.touchpad.passthrough
    }

    fn set_raw_input(&mut self, pin: &str, value: Signal) {
        self.raw_signals.set_pin(SOURCE, pin, value);
        self.input.invalidate_input();
        if let Some(base) = &mut self.base_input {
            base.invalidate_input();
        }
    }

    fn refresh_sticks(&mut self, time: f64, filter: bool) {
        let time = self.stick_time.max(time);
        let dt = (time - self.stick_time).clamp(0., 0.05) as f32;
        self.stick_time = time;
        const STICKS: [&str; 2] = ["left_stick", "right_stick"];
        for (i, pin) in STICKS.into_iter().enumerate() {
            self.raw_signals
                .set_pin(SOURCE, pin, Signal::Vec2(self.raw_sticks[i]));
        }
        self.input.tick(&self.raw_signals, dt, !filter);
        if let Some(base) = &mut self.base_input {
            base.tick(&self.raw_signals, dt, !filter);
        }
        // Borrow the same processed values for layer activation and shortcuts.
        // Keep the editable control bus separate from the physical input bus.
        // Physical pins have stable names. Overwrite their values in place,
        // including any inputs masked on the previous tick. Derived directions,
        // zones and gestures are all rewritten below.
        for (pin, &value) in self.input.signals.pins_of(SOURCE) {
            if pin != "__gyro_mult" {
                self.signals.set_pin(SOURCE, pin, value);
            }
        }
        // Evaluate native swipe gestures before actions/layers on every FIFO
        // control edge and drained input tick, independently of mouse routing.
        let passthrough = self.passes_touch();
        let base = self.base_input.as_mut().unwrap_or(&mut self.input);
        for (i, pins) in [["touch1_active","btn_touchpad"],["touch2_active","btn_misc2"]].into_iter().enumerate() {
            if !passthrough && self.touchpad.direct(i) {continue;}
            for pin in pins {
                if pin == "btn_misc2" && (!self.touchpad.split_pad() || passthrough) {continue;}
                self.signals.set_pin(SOURCE, pin, Signal::Bool(false));
                base.signals.set_pin(SOURCE, pin, Signal::Bool(false));
            }
        }
        let (swipes, zones) = if passthrough {
            ([false; crate::touchpad::SWIPE_PINS.len()], [false; crate::touchpad::zones::PINS.len()])
        } else {
            let clicks = ["btn_touchpad", "btn_misc2"].map(|pin| {
                self.raw_signals.get_pin(SOURCE, pin).is_some_and(|s| s.as_bool())
            });
            self.touchpad.controls((time * 1e9) as u64, !filter, clicks)
        };
        if let Some(buttons) = self.touchpad.steam_buttons() {
            for (pin, &down) in crate::touchpad::steam::PINS.into_iter().zip(buttons) {
                self.signals.set_pin(SOURCE, pin, Signal::Bool(!passthrough && down));
                base.signals.set_pin(SOURCE, pin, Signal::Bool(!passthrough && down));
            }
        }
        for (pin, down) in crate::touchpad::SWIPE_PINS.into_iter().zip(swipes)
            .chain(crate::touchpad::zones::PINS.into_iter().zip(zones)) {
            self.signals.set_pin(SOURCE, pin, Signal::Bool(down));
            base.signals.set_pin(SOURCE, pin, Signal::Bool(down));
        }
        for (i, stick) in [Stick::Left, Stick::Right].into_iter().enumerate() {
            let pin = STICKS[i];
            // Studio's controls and gyro run in separate graphs. Keep the
            // original processed vector on the input bus for the RWS sweep.
            let value = if self.measuring.is_some() && stick == self.profile.gyro.motion.flick.stick
            {
                self.signals.set_pin(SOURCE, pin, Signal::Vec2(Vec2::ZERO));
                self.signals
                    .set_pin(SOURCE, AXES[2 * i], Signal::Float(0.));
                self.signals
                    .set_pin(SOURCE, AXES[2 * i + 1], Signal::Float(0.));
                Vec2::ZERO
            } else {
                self.input.stick(pin)
            };
            let directions = [
                self.profile.input.lstick_directions,
                self.profile.input.rstick_directions,
            ][i];
            let overlap = [
                self.profile.input.lstick_overlap_degrees,
                self.profile.input.rstick_overlap_degrees,
            ][i];
            for (&direction, value) in DIRECTIONS[i * 4..i * 4 + 4]
                .iter()
                .zip(directions.values(value, overlap))
            {
                self.signals.set_pin(
                    SOURCE,
                    direction,
                    Signal::Float(value),
                );
            }
            let boundary = self.profile.stick_zones.boundaries(i, self.positions[i].region);
            let position = stick_position(&mut self.zone_layout, i, value, boundary);
            self.positions[i] = position;
            for zone in STICK_ZONE_PINS[i] {
                self.signals.set_pin(SOURCE, zone, Signal::Bool(position.pressed(i, zone)));
            }
            let base_value = self.base_source().stick(pin);
            let base_boundary = self.base_zone_settings
                .boundaries(i, self.base_positions[i].region);
            self.base_positions[i] = if base_value == value && base_boundary == boundary {
                position
            } else {
                stick_position(&mut self.zone_layout, i, base_value, base_boundary)
            };
        }
        self.mask_handoff_inputs();
    }
    pub fn processed_axes(&self) -> [f32; 6] {
        let mut axes: [f32; 6] = std::array::from_fn(|i| {
            self.input.signals.get_pin(SOURCE, AXES[i])
                .map_or(0., |signal| signal.as_float())
        });
        axes[1] = -axes[1];
        axes[3] = -axes[3];
        axes
    }

    fn base_source(&self) -> &NativeInput {
        self.base_input.as_ref().unwrap_or(&self.input)
    }
    pub fn base_trigger_inputs(&self) -> [Option<&'static str>; 4] {
        TRIGGER_STAGE_PINS.map(|pin| {
            self.base_source().signals.get_pin(SOURCE, pin)
                .is_some_and(|v| v.as_bool())
                .then_some(pin)
        })
    }

    /// Capture, global shortcuts and layer triggers share the base stick's hysteresis.
    pub fn base_stick_positions(&self) -> [StickPosition; 2] {
        self.base_positions
    }
    pub fn reset(&mut self) {
        self.radial = Default::default();
        self.pending_haptic = Default::default();
        self.mouse_gyro_enabled_at = None;
        self.touchpad.reset();
        self.positions = Default::default();
        self.base_positions = Default::default();
        self.stick_time = 0.;
        self.action_time_ns = 0;
        self.input.reset();
        if let Some(base) = &mut self.base_input {
            base.reset();
        }
        self.stick_mouse.state = Default::default();
        self.raw_sticks = [Vec2::ZERO; 2];
        for value in self.raw_signals.values_mut() {
            *value = value.zeroed();
        }
        self.clock.reset();
        self.controls.runner.state.clear();
        self.controls.valid = false;
        self.keys_dirty = true;
        self.pending_wheel = false;
        self.chord_wait.reset();
        for wire in &mut self.controls.trigger_wires {
            wire.hold_back = Default::default();
        }
        for state in &mut self.action_states {
            *state = ActionState {
                competition: state.competition,
                ..Default::default()
            };
        }
        self.clear_gyro_motion();
        self.accel = None;
        self.clear_flick_output();
        self.flick_snapshot_blocked = false;
        self.clear_turn_output();
        self.turn_held.fill(false);
        self.measuring = None;
        self.trial_scale = None;
        self.measurement_scale = None;
        self.restore_measurement_scale();
        self.gyro.graph.nodes[1].params.remove("cal_measure");
        self.activation_pressed = false;
        self.gyro_latched = false;
        self.last_paused = false;
        self.frame.mouse_delta = [0.0; 2];
        self.frame.scroll = [0; 2];
        self.refresh_sticks(0., false);
        self.eval_controls(false, 0);
    }
    /// Shape the physical contribution before game compensation and IMU mixing.
    fn mapped_pad(&mut self) -> Option<PadState> {
        self.physical_pad.map(|mut pad| {
            if let Some((rotated, value)) = self.rotated_stick {
                for binding in self.profile.gamepad_bindings.iter().flatten() {
                    if pad_binding::stick(&binding.input) == Some(rotated) {
                        if let Some(output) = pad_binding::stick(&binding.output) {
                            for (pin, component) in pad_binding::stick_pins(output)
                                .into_iter().zip([value.x, value.y]) {
                                pad.set(pin, Signal::Float(component));
                            }
                        }
                    }
                }
            }
            self.pad_curves.apply(&mut pad);
            pad
        })
    }
    fn update_pad(&mut self) {
        if !self.profile.gyro.uses_sensor_passthrough() {
            self.frame.imu = ImuState::Off;
        } else if self.frame.imu == ImuState::Off {
            self.frame.imu = ImuState::Neutral;
        }
        if self.trial_scale.is_some() {
            self.frame.pad = self.physical_pad.map(|_| PadState {
                right_x: axis_to_i16(self.turn_stick),
                ..Default::default()
            });
            if !self.frame.held.is_empty() {
                self.frame.held.clear();
                self.held_revision = self.held_revision.wrapping_add(1);
            }
            self.frame.scroll = [0; 2];
            return;
        }
        self.frame.pad = self.mapped_pad().map(|mut pad| {
            if self.profile.virtual_gamepad == GamepadTarget::DualSense {
                pad.mic_mute = self.source_has_mic_button
                    && self.raw_signals.get_pin(SOURCE, "btn_misc1").is_some_and(|s| s.as_bool());
            }
            if let Some(settings) = self.touchpad.settings() {
                for (i, value) in [&mut pad.left_trigger, &mut pad.right_trigger].into_iter().enumerate() {
                    if settings.modes[i] == crate::touchpad::steam::Mode::Trigger {
                        *value = (*value).max((self.touchpad.fields()[i].pressure * 255.).round() as u8);
                    }
                }
            }
            if self.passes_touch() {
                pad.touchpad_click |= self.raw_signals.get_pin(SOURCE, "btn_touchpad").is_some_and(|s| s.as_bool());
                pad.touches = self.touchpad.fields().map(|contact| contact.active.then(|| [
                    axis_to_i16(contact.x * 2.0 - 1.0), axis_to_i16(1.0 - contact.y * 2.0),
                ]));
            }
            if self.measuring.is_some() {
                pad.right_x = 0;
                pad.right_y = 0;
            }
            let aim = self.gyro_stick;
            let right = self.jsm.right.filter(|_| self.measuring.is_none()).unwrap_or_else(|| {
                self.jsm.mapped_right(Vec2::new(axis_from_i16(pad.right_x), axis_from_i16(pad.right_y)))
            });
            let mut right_x = right.x + aim.x;
            pad.right_y = axis_to_i16(right.y + aim.y);
            for (pin, v) in &self.motion_pad {
                match pin.as_str() {
                    "left_stick_x" => pad.left_x = axis_to_i16(axis_from_i16(pad.left_x) + v),
                    "left_stick_y" => pad.left_y = axis_to_i16(axis_from_i16(pad.left_y) + v),
                    "right_stick_x" => right_x += v,
                    "right_stick_y" => pad.right_y = axis_to_i16(axis_from_i16(pad.right_y) + v),
                    "left_trigger" => {
                        pad.left_trigger = pad.left_trigger.max((v.max(0.) * 255.).round() as u8)
                    }
                    "right_trigger" => {
                        pad.right_trigger = pad.right_trigger.max((v.max(0.) * 255.).round() as u8)
                    }
                    _ => {
                        if *v > 0. {
                            pad.set(pin, Signal::Bool(true));
                        }
                    }
                }
            }
            // Fit and apply queued angles against the same clamped base axis.
            let base_x = axis_from_i16(axis_to_i16(right_x));
            pad.right_x = axis_to_i16(base_x + self.turn_stick);
            pad
        });
        if self.motion_held.is_empty() && self.touchpad.held.is_empty() {
            if self.frame.held != self.controls_held {
                self.frame.held.clone_from(&self.controls_held);
                self.held_revision = self.held_revision.wrapping_add(1);
            }
            return;
        }
        let combined = self
            .controls_held
            .union(&self.motion_held)
            .cloned()
            .chain(self.touchpad.held.iter().cloned())
            .collect();
        if self.frame.held != combined {
            self.frame.held = combined;
            self.held_revision = self.held_revision.wrapping_add(1);
        }
    }
    fn clear_gyro_motion(&mut self) {
        self.frame.imu = ImuState::Off;
        self.jsm.clear_gyro();
        if self.trial_scale.is_some() {
            self.clear_turn_output();
        }
        let measurement = self
            .measuring
            .as_ref()
            .map(|_| self.motion.telemetry.clone());
        self.motion.reset_stream(&self.profile.gyro);
        if let Some(t) = measurement {
            self.motion.measurement_mode();
            self.motion.telemetry.measuring = self.measuring.clone();
            self.motion.telemetry.measured_degrees = t.measured_degrees;
            self.motion.telemetry.measurement_peak = t.measurement_peak;
            self.motion.telemetry.measurement_error = t.measurement_error;
        }
        self.gyro.state.clear();
        self.gyro_stick = Vec2::ZERO;
        self.last_stick_gyro_ns = None;
        self.rotated_stick = None;
        self.motion_held.clear();
        self.motion_pad.clear();
        for state in &mut self.binding_states {
            *state = BindingState::default();
        }
        self.update_pad();
    }
    fn pressed(&self, input: &Option<String>) -> bool {
        input
            .as_deref()
            .is_some_and(|i| self.input_value(i) > self.profile.gyro.activation_threshold)
    }
    fn paused(&self) -> bool {
        let gyro = &self.profile.gyro;
        (gyro.activation == "always" || gyro.activation_mode == GyroActivationMode::Toggle)
            && gyro.pause_input.as_deref().is_some_and(|inputs| {
                self.gyro_group_pressed(inputs, gyro.activation_threshold)
            })
    }
    fn flick_active(&self) -> bool {
        let g = &self.profile.gyro;
        let f = &g.motion.flick;
        g.flick_available()
            && self.measuring.is_none()
            && (f.enable_input.is_none() || self.pressed(&f.enable_input))
            && !self.pressed(&f.pause_input)
    }
    fn flick_source_block(&self) -> Option<Stick> {
        let f = &self.profile.gyro.motion.flick;
        (self.flick_active()
            && match f.suppress {
                Suppress::Full => true,
                Suppress::Deadzone => {
                    let threshold = self.jsm.flick_threshold()
                        * if self.jsm.flick_engaged() { 0.9 } else { 1.0 };
                    f.enabled && self.stick_value_radial(f.stick).length() >= threshold
                }
                Suppress::Off => false,
            })
        .then_some(f.stick)
    }
    fn clear_flick_output(&mut self) {
        self.flick_axis_packet = None;
        self.jsm.reset_sticks();
    }

    fn begin_flick_axis(&mut self, index: u8, time_ns: u64) {
        let flick = &self.profile.gyro.motion.flick;
        if !flick.enabled || index >= 4 || (index < 2) != (flick.stick == Stick::Left) {
            return;
        }
        let bit = 1 << (index % 2);
        if let Some((stamp, axes)) = &mut self.flick_axis_packet {
            if *stamp == time_ns && *axes & bit == 0 {
                *axes |= bit;
                return;
            }
            // A new timestamp or a second update of the same component closes
            // the previous vector, before the new axis overwrites it.
            self.observe_flick_sample();
        }
        self.flick_axis_packet = Some((time_ns, bit));
    }

    fn observe_flick_sample(&mut self) {
        let flick = &self.profile.gyro.motion.flick;
        if !flick.enabled {
            return;
        }
        let thumb = self.stick_value_radial(flick.stick);
        if thumb.length() < self.jsm.flick_threshold() * 0.9 {
            self.flick_snapshot_blocked = false;
        }
        if !self.flick_snapshot_blocked && self.flick_active() {
            self.jsm.observe_flick(thumb);
        }
    }
    fn clear_turn_output(&mut self) {
        self.turns.clear();
        self.turn_stick = 0.;
        self.turn_stick_owed = 0.;
    }
    fn stick_value(&self, stick: Stick) -> Vec2 {
        let (x, y) = match stick {
            Stick::Left => ("left_stick_x", "left_stick_y"),
            Stick::Right => ("right_stick_x", "right_stick_y"),
        };
        Vec2::new(self.input_value(x), self.input_value(y))
    }
    /// Flick reads the calibrated physical Vec2 directly, before control masking.
    /// NativeInput also derives scalar axes from this radial result, but Flick's
    /// trigger, snapshot guards and suppression must share this explicit source.
    fn stick_value_radial(&self, stick: Stick) -> Vec2 {
        let pin = match stick {
            Stick::Left => "left_stick",
            Stick::Right => "right_stick",
        };
        if self.handoff_blocked.contains(pin) {
            Vec2::ZERO
        } else {
            self.input.stick(pin)
        }
    }
    pub fn input_value(&self, input: &str) -> f32 {
        input_pin(input)
            .and_then(|pin| self.signals.get_pin(SOURCE, pin))
            .map_or(0.0, |signal| signal.as_float())
    }
    pub fn layer_time_ns(&self) -> u64 {
        self.action_time_ns
    }

    /// Hold modifiers use physical values and base ring geometry. A layer may
    /// change filtering, deadzones or rings without changing its own trigger.
    pub fn layer_input_value(&self, input: &str, base: &Profile, _active: bool) -> f32 {
        if self.handoff_blocked.contains(input) {
            return 0.;
        }
        let base_value = || {
            input_pin(input)
                .and_then(|pin| self.base_source().signals.get_pin(SOURCE, pin))
                .map_or(0., |v| v.as_float())
        };
        let (index, part) = if let Some(part) = input.strip_prefix("left_stick_") {
            (0, part)
        } else if let Some(part) = input.strip_prefix("right_stick_") {
            (1, part)
        } else {
            return base_value();
        };
        if STICK_ZONE_PINS[index].contains(&input) {
            return f32::from(self.base_positions[index].pressed(index, input));
        }
        let value = self.base_source().stick(if index == 0 {
            "left_stick"
        } else {
            "right_stick"
        });
        let overlap = [
            base.input.lstick_overlap_degrees,
            base.input.rstick_overlap_degrees,
        ][index];
        let directions =
            [base.input.lstick_directions, base.input.rstick_directions][index].values(value, overlap);
        match part {
            "left" => directions[0],
            "right" => directions[1],
            "up" => directions[2],
            "down" => directions[3],
            _ => base_value(),
        }
    }
    fn gyro_activation_pressed(&self) -> bool {
        let gyro = &self.profile.gyro;
        // Hysteresis prevents an analog input from repeatedly toggling.
        let release_band =
            if gyro.activation_mode == GyroActivationMode::Toggle && self.activation_pressed {
                0.1
            } else {
                0.
            };
        self.gyro_group_pressed(&gyro.activation, (gyro.activation_threshold - release_band).max(0.))
    }
    fn gyro_group_pressed(&self, inputs: &str, threshold: f32) -> bool {
        let pressed = |input: &str| {
            let input = input.trim();
            // Passthrough masks touch actions, but the gyro gate can observe the
            // same physical contact or click that is sent to the virtual pad.
            if self.passes_touch() && matches!(input, "touch1" | "touch2" | "touchpad") {
                return !self.handoff_blocked.contains(input)
                    && input_pin(input)
                        .and_then(|pin| self.raw_signals.get_pin(SOURCE, pin))
                        .is_some_and(|signal| signal.as_float() > threshold);
            }
            self.input_value(input) > threshold
        };
        if inputs.contains('|') {
            inputs.split('|').any(pressed)
        } else {
            inputs.split('+').all(pressed)
        }
    }
    fn eval_controls(&mut self, allow_toggle: bool, now_ns: u64) {
        self.mask_handoff_inputs();
        self.action_time_ns = self.action_time_ns.max(now_ns);
        if self.trial_scale.is_some() {
            self.update_pad();
            return;
        }
        let blocked = self.flick_source_block();
        self.controls.evaluate(&mut self.signals, blocked);
        let signals = &self.signals;
        self.chord_wait
            .sample(self.action_time_ns, allow_toggle, |input| {
                let pin = input_pin(input).unwrap();
                let stick_blocked = blocked.is_some_and(|stick| {
                    let prefix = if stick == Stick::Left {
                        "left_stick"
                    } else {
                        "right_stick"
                    };
                    pin == prefix
                        || pin.strip_prefix(prefix).is_some_and(|suffix| {
                            matches!(suffix, "_x" | "_y" | "_up" | "_down" | "_left" | "_right")
                        })
                });
                if stick_blocked {
                    0.0
                } else {
                    signals.get_pin(SOURCE, pin).map_or(0.0, |v| v.as_float())
                }
            });
        if let Some(pad) = &mut self.physical_pad {
            *pad = PadState::default();
            for (input, output, cue) in &mut self.controls.stick_wires {
                let (input,output) = (*input,*output);
                if blocked == Some(input) {
                    continue;
                }
                if !cue.strength.off() {
                    let [x,y] = pad_binding::stick_pins(input).map(|pin| signals.get_pin(SOURCE,pin).map_or(0., |v| v.as_float()));
                    cue.sample(x.hypot(y),allow_toggle,&mut self.pending_haptic);
                }
                for (source, target) in pad_binding::stick_pins(input).into_iter()
                    .zip(pad_binding::stick_pins(output))
                {
                    if let Some(&value) = signals.get_pin(SOURCE, source) {
                        pad.set(target, value);
                    }
                }
            }
            // The travel and DS digital bit use the same delayed value.
            // Compose button actions only after routing the analog levels.
            for wire in &mut self.controls.trigger_wires {
                let raw = signals.get_pin(SOURCE, &wire.input).map_or(0., |v| v.as_float());
                let value = wire.hold_back.sample(
                    raw, self.chord_wait.analog(&wire.input), self.action_time_ns,
                );
                wire.cue.sample(value,allow_toggle,&mut self.pending_haptic);
                pad.set(&wire.output, Signal::Float(value));
                pad.set(wire.digital, Signal::Float(value));
            }
        }
        for (i, (action, state)) in self
            .mapped_actions
            .iter()
            .zip(&mut self.action_states)
            .enumerate()
        {
            let get = |pin: &str| {
                self.controls
                    .runner
                    .result
                    .sink_outputs
                    .get_pin(ACTIONS, pin)
                    .is_some_and(|v| v.as_bool())
            };
            let disposition = self.chord_wait.action(i);
            let pins = &self.action_pins[i];
            let condition = get(&pins.condition) && !disposition.rejected;
            let raw = get(&pins.raw);
            let was_active = state.active;
            let serial = state.output_serial();
            let active = state.recognize(action, condition, raw, disposition, allow_toggle, self.action_time_ns);
            let recognized = state.output_serial();
            if recognized != state.cue_serial && (active || action.toggle) && !disposition.waiting {
                if allow_toggle && !action.haptic.off() && !action.output.contains("layer:") {
                    self.pending_haptic = self.pending_haptic.max(action.haptic);
                }
                state.cue_serial = recognized;
            }
            let advance = action.cycle && active && allow_toggle
                && (!was_active || serial != state.output_serial());
            if advance {
                state.cycle_step = flexinput_core::menu::cycle_step(
                    &[0, 1, 2, 3][..pins.steps.len()], state.cycle_step, 1);
            }
            let pins = pins.selected(state);
            self.keys_dirty |= advance || (was_active != active && !pins.keys.is_empty());
            if active {
                pins.hold_pad(&mut self.physical_pad);
            }
            let rising = !state.active || advance;
            if active && rising && allow_toggle {
                if let Some(delta) = pins.wheel {
                    self.pending_wheel = true;
                    for (i, d) in delta.into_iter().enumerate() {
                        self.frame.scroll[i] += d;
                        state.pending_scroll[i] += d;
                    }
                }
                state.repeat_armed = action.repeat_ms.is_some();
                state.elapsed = 0.;
            }
            if !active {
                state.repeat_armed = false;
                state.elapsed = 0.;
            }
            state.raw = raw;
            state.active = active;
        }
        self.update_radial_pulse();
        // Keep held keys across axis reports. Rebuild the union on an edge
        // so two actions sharing a key still release it only after both end.
        if self.keys_dirty {
            self.controls_held.clear();
            if let Some((_, pins)) = &self.radial.pulse {
                self.controls_held.extend(pins.keys.iter().cloned());
            }
            for (pins, state) in self.action_pins.iter().zip(&self.action_states) {
                if state.active {
                    self.controls_held.extend(pins.selected(state).keys.iter().cloned());
                }
            }
            self.keys_dirty = false;
        }
        let gyro = &self.profile.gyro;
        let toggle = gyro.activation_mode == GyroActivationMode::Toggle;
        let pressed = self.gyro_activation_pressed();
        if toggle && allow_toggle && pressed && !self.activation_pressed {
            self.gyro_latched = !self.gyro_latched;
        }
        self.activation_pressed = pressed;
        let paused = self.paused();
        let active = gyro.enabled
            && !paused
            && (gyro.activation == "always" || if toggle { self.gyro_latched } else { pressed });
        if paused && !self.last_paused {
            // Motion actions are Studio button outputs. Release even if the aim
            // gate was already closed and JSM continues to track orientation.
            self.motion_held.clear();
            self.motion_pad.clear();
            self.binding_states.fill_with(BindingState::default);
        }
        if paused != self.last_paused && (!gyro.uses_jsm_aim() || self.measuring.is_some()) {
            self.clock.reset();
            self.clear_gyro_motion();
            if self.measuring.is_some() {
                self.motion.telemetry.measurement_error = Some("测量期间已暂停，请重新测量".into());
            }
        } else if active != self.active && self.measuring.is_none() {
            if !gyro.uses_jsm_aim() { self.clock.reset(); }
            self.mouse_gyro_enabled_at = (active && gyro.uses_jsm_aim()
                && gyro.output == GyroOutput::Mouse && now_ns != 0).then_some(now_ns);
            if !active { self.jsm.block_gyro(); }
            self.motion.reset_filters();
            self.gyro.state.clear();
            self.gyro_stick = Vec2::ZERO;
            self.frame.imu = ImuState::Off;
            self.rotated_stick = None;
        }
        // Compose once below, after rotation and flick gating have settled.
        self.last_paused = paused;
        self.active = active;
        if let Some((stick, _)) = self.rotated_stick {
            if self.profile.gyro.motion.mode == MotionMode::StickRotation
                && self.stick_value(stick).length() < self.profile.gyro.motion.rotation.deadzone
            {
                self.rotated_stick = None;
                self.motion.rotate(&self.profile.gyro, Vec2::ZERO, 0., 0.);
            }
        }
        for i in 0..self.profile.gyro.motion.turns.len() {
            let t = &self.profile.gyro.motion.turns[i];
            let pressed = self.input_value(&t.input) > self.profile.gyro.activation_threshold;
            if allow_toggle
                && pressed
                && !self.turn_held[i]
                && self.profile.gyro.enabled
                && !paused
                && self.measuring.is_none()
            {
                self.turns.push(PendingTurn {
                    degrees: t.degrees,
                    seconds: t.duration_ms / 1000.,
                    output: t.output,
                });
            }
            self.turn_held[i] = pressed;
        }
        if paused {
            self.clear_turn_output();
        }
        let flick = &self.profile.gyro.motion.flick;
        if flick.enabled
            && self.pressed(&flick.pause_input)
            && self.stick_value_radial(flick.stick).length() >= self.jsm.flick_threshold()
        {
            // Reuse the snapshot guard: releasing a pause at the rim must not
            // create a new turn from a stick push that happened while paused.
            self.flick_snapshot_blocked = true;
        }
        if !self.flick_active() {
            self.flick_axis_packet = None;
            self.jsm.clear_stick();
        }
        self.update_pad();
    }
    pub fn process(&mut self, event: &InputEvent) -> &Frame {
        self.process_event(event, true)
    }
    /// Seed controls from a device snapshot. A held control is not a press
    /// edge and must not toggle gyro on after a reload or reconnect.
    pub fn process_snapshot(&mut self, event: &InputEvent) -> &Frame {
        self.process_event(event, false)
    }
    fn clear_frame_deltas(&mut self) {
        self.frame.mouse_delta = [0.0; 2];
        self.frame.scroll = [0; 2];
        if std::mem::take(&mut self.pending_wheel) {
            for state in &mut self.action_states {
                state.pending_scroll = [0; 2];
            }
        }
    }
    /// Stage only the first component of a verified, adjacent same-report
    /// stick vector. The second component commits both through process().
    pub fn stage_stick_axis(&mut self, index: u8, value: i16, host_ns: u64) {
        debug_assert!(index < 4);
        self.store_axis(AXES[index as usize], index, value, host_ns, true);
    }
    fn store_axis(&mut self, pin: &str, index: u8, value: i16, now_ns: u64, allow_toggle: bool) {
        let value = if self.profile.radial_menus.is_empty() { value } else { self.radial.axis(index, value) };
        if allow_toggle {
            self.begin_flick_axis(index, now_ns);
        }
        let mut v = axis_from_i16(value);
        if index == 1 || index == 3 {
            v = -v;
        } // SDL: down +; Flex/XInput: up +.
        if index >= 4 {
            v = v.max(0.0);
        }
        self.set_raw_input(pin, Signal::Float(v));
        if index < 4 {
            self.raw_sticks[index as usize / 2][index as usize % 2] = v;
        }
    }
    fn process_event(&mut self, event: &InputEvent, allow_toggle: bool) -> &Frame {
        self.clear_frame_deltas();
        let now_ns = event.time().host_ns;
        match *event {
            InputEvent::Button { index, down, .. } => {
                if let Some(pin) = BUTTON_PINS.get(index as usize) {
                    let consumed = self.radial_button(index, down, allow_toggle, now_ns);
                    self.set_raw_input(pin, Signal::Bool(down && !consumed));
                    self.refresh_sticks(now_ns as f64 / 1e9, allow_toggle);
                    self.eval_controls(allow_toggle, now_ns);
                }
            }
            InputEvent::Axis { index, value, .. } => {
                if let Some(pin) = AXES.get(index as usize) {
                    self.store_axis(pin, index, value, now_ns, allow_toggle);
                    self.refresh_sticks(now_ns as f64 / 1e9, allow_toggle);
                    let f = &self.profile.gyro.motion.flick;
                    if !allow_toggle && f.enabled && self.stick_value_radial(f.stick).length() >= self.jsm.flick_threshold() {
                        self.flick_snapshot_blocked = true;
                    }
                    self.eval_controls(allow_toggle, now_ns);
                }
            }
            InputEvent::Touch {
                pad,
                finger,
                active,
                x,
                y,
                pressure,
                ..
            } => {
                self.touchpad.contact(pad, finger, active, x, y, pressure);
                self.refresh_touch_signals();
                self.refresh_sticks(now_ns as f64 / 1e9, allow_toggle);
                self.eval_controls(allow_toggle, now_ns);
            }
            InputEvent::Gyro { time, value } => {
                self.process_gyro(time, value);
            }
            InputEvent::Accel { time, value } => {
                if value.iter().all(|v| v.is_finite() && v.abs() < 200.) && time.host_ns > 0 {
                    if self.accel.is_none_or(|(last, _)| time.host_ns >= last) {
                        let c = &self.sensor_calibration;
                        self.accel = Some((
                            time.host_ns,
                            motion::accel_bus(motion::calibrated(
                                value,
                                c.accel_offset,
                                c.accel_scale,
                                c.accel_sign,
                                c,
                            )),
                        ));
                    }
                } else {
                    self.accel = None;
                    if self.gyro_sample_needs_accel() {
                        self.clear_gyro_motion();
                        if self.measuring.is_some() {
                            self.motion.telemetry.measurement_error =
                                Some("加速度采样中断，请重新测量".into());
                        }
                    }
                }
            }
            InputEvent::Disconnected { .. } => self.reset(),
        }
        if matches!(
            event,
            InputEvent::Touch { .. } | InputEvent::Button { .. } | InputEvent::Axis { .. }
        ) {
            self.advance_touch(now_ns, !allow_toggle);
            let g = &self.profile.gyro;
            if g.motion.button_stability.enabled && g.uses_jsm_aim() && self.measuring.is_none() {
                let mut levels = [0.; 8];
                for (value, key) in levels.iter_mut().zip(&g.motion.button_stability.inputs) {
                    *value = self.input_value(key);
                }
                self.jsm.guard_buttons(levels, now_ns, allow_toggle && self.active);
            }
        }
        &self.frame
    }

    pub fn set_source_identity(&mut self, vendor: u16, product: u16) {
        self.clock.set_switch_pro((vendor, product) == (0x057e, 0x2009));
        self.source_has_mic_button = vendor == 0x054c && matches!(product, 0x0ce6 | 0x0df2);
    }

    pub fn set_steam_controller(&mut self, active:bool) {
        self.touchpad.set_steam(active);
    }
    pub fn routed_touch(&self) -> bool {
        self.touchpad.zoned() && !self.passes_touch()
    }
    pub fn set_touchpad_count(&mut self, count: u16) {
        self.touchpad.set_count(count);
        self.refresh_touch_signals();
        self.advance_touch((self.stick_time * 1e9) as u64, true);
    }
    fn refresh_touch_signals(&mut self) {
        for (pin, contact) in crate::profile::TOUCH_PINS
            .iter()
            .zip(self.touchpad.fields())
        {
            self.set_raw_input(pin, Signal::Bool(contact.active));
        }
    }
    pub fn touch_contacts(&self) -> crate::touchpad::Contacts {
        self.touchpad.contacts
    }
    fn advance_touch(&mut self, now_ns: u64, snapshot: bool) {
        // Normal control ticks already composed the pad in eval_controls.
        // Snapshots still have to baseline contacts when the device changes.
        if !snapshot && ((!self.profile.touchpad.enabled && !self.touchpad.zoned()) || self.passes_touch()) {
            return;
        }
        let now_ns = if now_ns == 0 {
            (self.stick_time * 1e9) as u64
        } else {
            now_ns
        };
        let clicks = ["btn_touchpad", "btn_misc2"].map(|pin| {
            self.raw_signals
                .get_pin(SOURCE, pin)
                .is_some_and(|s| s.as_bool())
        });
        if self.passes_touch() {
            self.update_pad();
            return;
        }
        let out = self.touchpad.tick(now_ns, clicks, snapshot);
        if self.measuring.is_none() {
            for (value, delta) in self.frame.mouse_delta.iter_mut().zip(out.mouse) {
                *value += delta;
            }
        }
        for (value, delta) in self.frame.scroll.iter_mut().zip(out.scroll) {
            *value += delta;
        }
        self.update_pad();
    }

    fn fresh_accel(&self, now_ns: u64) -> Option<Vec3> {
        self.accel.and_then(|(last, value)| {
            now_ns
                .checked_sub(last)
                .filter(|age| *age < MAX_GAP_NS)
                .map(|_| value)
        })
    }

    fn gyro_sample_needs_accel(&self) -> bool {
        let gyro = &self.profile.gyro;
        if self.measuring.is_some() || (gyro.uses_jsm_aim() && !gyro.enabled) {
            return gyro.motion.space.uses_gravity();
        }
        gyro.needs_accel()
    }

    /// Snapshot the live left-stick counter-steer inputs for this gyro sample.
    /// The stick is read passively from the processed control bus: calibration
    /// and deadzones are already applied. Its amplitude `u` is the same
    /// direction-pin value A/D actions compare against their threshold
    /// (`left_stick_left` for x<0, `left_stick_right` for x>0, else 0), so the
    /// gain starts at the same instant as WASD movement under either direction
    /// mode. The factor comes from the active (resolved) profile's threshold
    /// and the cached shape of its `stick_curves.left`; direction sign is
    /// decided later against the final screen velocity.x. The active profile
    /// also decides `suppress_accel` for this sample. Nothing here writes
    /// sticks or signals.
    fn opposite_stick_gain(&self) -> jsm::OppositeGain {
        let stick_x = self.input_value("left_stick_x");
        let amplitude = if stick_x < 0.0 {
            self.input_value("left_stick_left")
        } else if stick_x > 0.0 {
            self.input_value("left_stick_right")
        } else {
            0.0
        };
        let gain = &self.profile.gyro.motion.left_stick_opposite_gain;
        let factor = gain.factor(amplitude, |progress| self.left_opposite_curve.eval(progress));
        // The same switch only matters while `factor` is actually above 1
        // against the final screen yaw; see OppositeGain::scale.
        jsm::OppositeGain { stick_x, factor, suppress_accel: gain.suppress_accel }
    }

    fn process_gyro(&mut self, time: SampleTime, value: [f32; 3]) {
        self.gyro_events += 1;
        // A timed trial is output-driven; physical gyro samples must not add
        // displacement or overwrite mouse counts queued by the turn adapter.
        if self.trial_scale.is_some() {
            return;
        }
        if !value.iter().all(|v| v.is_finite() && v.abs() < 100.) {
            self.invalid_values += 1;
            self.clock.reset();
            self.clear_gyro_motion();
            if self.measuring.is_some() {
                self.motion.telemetry.measurement_error = Some("收到无效采样，请重新测量".into());
            }
            return;
        }
        // Even an equal-valued sample is a new interval.
        let previous_errors = self.clock.stats.invalid_timestamps + self.clock.stats.gaps;
        let Some(dt) = self.clock.step(time) else {
            self.clear_gyro_motion();
            if self.measuring.is_some()
                && self.clock.stats.invalid_timestamps + self.clock.stats.gaps > previous_errors
            {
                self.motion.telemetry.measurement_error = Some("采样时间中断，请重新测量".into());
            }
            return;
        };
        if time.host_ns == 0 {
            self.clear_gyro_motion();
            return;
        }
        if !self.profile.gyro.enabled && !self.profile.gyro.uses_jsm_aim() {
            return;
        }
        self.last_stick_gyro_ns = Some(time.host_ns);
        let accel = self.fresh_accel(time.host_ns);
        if self.gyro_sample_needs_accel() && accel.is_none() {
            self.clear_gyro_motion();
            if self.measuring.is_some() {
                self.motion.telemetry.measurement_error = Some("加速度采样中断，请重新测量".into());
            }
            return;
        }
        let c = &self.sensor_calibration;
        let raw = motion::gyro_bus(motion::calibrated(
            value,
            self.bias_rad_s,
            [1.; 3],
            c.gyro_sign,
            c,
        ));
        if !self.profile.gyro.enabled {
            self.jsm.sample(raw, accel, dt, [false; 2], false, None, jsm::OppositeGain::default());
            return;
        }
        let reset = self.pressed(&self.profile.gyro.motion.reset_input);
        let neutral = self.pressed(&self.profile.gyro.motion.neutral_input);
        let tracking = [
            self.pressed(&self.profile.gyro.motion.trackball.horizontal_input),
            self.pressed(&self.profile.gyro.motion.trackball.vertical_input),
        ];
        let direct = self.profile.gyro.uses_sensor_passthrough();
        let result = self.motion.sample(
            &self.profile.gyro,
            raw,
            accel,
            dt,
            reset,
            neutral,
            tracking,
            c.gyro_noise_dps,
            c.accel_noise_g,
            time,
            self.measuring.is_none() && !direct && !self.profile.gyro.uses_jsm_aim(),
        );
        if direct {
            // Device telemetry uses the physical sample. Filters act on the
            // outgoing gyro in the original sensor basis.
            self.frame.imu = if let Some(accel) = accel.filter(|_| self.active) {
                ImuState::Sample(ImuSample {
                    timestamp_ns: self.clock.timestamp_ns(time),
                    gyro_dps: self.motion.filter_passthrough_gyro(
                        &self.profile.gyro.ds4_imu_filter,
                        raw,
                        accel,
                        dt,
                        time,
                        c.gyro_noise_dps,
                    ),
                    accel_g: (accel * BUS_ACCEL_G).to_array(),
                })
            } else {
                ImuState::Neutral
            };
            return;
        }
        if self.last_paused && self.measuring.is_some() {
            self.gyro_stick = Vec2::ZERO;
            self.update_pad();
            return;
        }
        if !self.last_paused && self.measuring.is_none() {
            self.update_motion_bindings(dt);
        } else {
            self.motion_held.clear();
            self.motion_pad.clear();
        }
        if self.measuring.is_none() && self.profile.gyro.uses_jsm_aim() {
            // JSM observes gravity and smoothing even while an activation button blocks output.
            let opposite = self.opposite_stick_gain();
            let mouse = self.jsm.sample(
                raw,
                accel,
                dt,
                tracking,
                self.active,
                Some((&mut self.motion.custom_filters, time)),
                opposite,
            );
            if self.active {
                // Keep fusion and filter state on the full sensor interval. Only
                // the portion after a button's host-time edge can move the mouse.
                let fraction = self.mouse_gyro_enabled_at.map_or(1., |edge| {
                    (time.host_ns.saturating_sub(edge) as f64 * 1e-9 / f64::from(dt)).min(1.) as f32
                });
                if fraction > 0. {
                    self.mouse_gyro_enabled_at = None;
                    self.add_jsm_mouse(mouse * fraction);
                }
            }
            self.update_pad();
            return;
        }
        if !self.active && self.measuring.is_none() {
            self.update_pad();
            return;
        }
        if self.measuring.is_none() {
            if let Some(steering) = result.steering {
                self.gyro_stick = steering;
                self.update_pad();
                return;
            }
            if self.profile.gyro.motion.mode == MotionMode::StickRotation {
                let stick = self.profile.gyro.motion.rotation.stick;
                let value = self.stick_value(stick);
                let rotated = self
                    .motion
                    .rotate(&self.profile.gyro, value, result.rate.x, dt);
                self.rotated_stick = Some((stick, rotated));
                self.update_pad();
                return;
            }
        }
        let rate = if self.measuring.is_some() && self.profile.gyro.uses_jsm_aim() {
            self.jsm.measurement_rate(raw, accel, dt)
        } else if self.measuring.is_some() {
            result.physical_rate
        } else {
            result.rate
        };
        self.gyro_signals
            .set_pin(SOURCE, "aim_rate", Signal::Vec2(rate / BUS_GYRO_DPS));
        if self.measuring.as_deref() == Some("yaw") {
            let pin = match self.profile.gyro.motion.flick.stick {
                Stick::Left => "left_stick",
                Stick::Right => "right_stick",
            };
            self.gyro_signals.set_pin(
                SOURCE,
                "calibration_stick",
                Signal::Vec2(self.input.stick(pin)),
            );
        }
        self.gyro.eval(&self.gyro_signals, dt);
        if self.measuring.is_some() {
            self.motion.telemetry.measured_degrees = self
                .gyro
                .result
                .sink_outputs
                .get_pin(GYRO, "measured")
                .map_or(0., |s| s.as_float());
            self.motion.telemetry.measurement_peak = self
                .gyro
                .result
                .sink_outputs
                .get_pin(GYRO, "peak")
                .map_or(0., |s| s.as_float());
            self.motion.telemetry.measuring = self.measuring.clone();
        }
        let Some(&Signal::Vec2(aim)) = self.gyro.result.sink_outputs.get_pin(GYRO, GYRO_AIM) else {
            return;
        };
        match self.profile.gyro.output {
            GyroOutput::Mouse => {
                self.frame.mouse_delta = [f64::from(aim.x), f64::from(aim.y)];
                self.mouse_total[0] += f64::from(aim.x);
                self.mouse_total[1] += f64::from(aim.y);
            }
            GyroOutput::RightStick if time.host_ns != 0 => {
                // RWS uses screen Y (down positive); gamepad Y is up positive.
                self.gyro_stick = Vec2::new(aim.x, -aim.y);
                self.last_stick_gyro_ns = Some(time.host_ns);
                self.update_pad();
            }
            GyroOutput::RightStick => {
                self.clock.reset();
                self.clear_gyro_motion();
            }
            GyroOutput::Ds4Imu | GyroOutput::DualSenseImu => {}
        }
        self.update_pad();
    }

    fn update_motion_bindings(&mut self, dt: f32) {
        self.motion_held.clear();
        self.motion_pad.clear();
        for (b, state) in self
            .profile
            .gyro
            .motion
            .bindings
            .iter()
            .zip(&mut self.binding_states)
        {
            let p = flexinput_core::imu::imu_pin(&b.input).expect("validated motion input");
            let physical = p.physical(&self.motion.reading);
            let input = (physical.abs() / b.range).clamp(0., 1.);
            let value = match b.curve_model {
                crate::bezier::CurveModel::Bezier => crate::bezier::sample(&b.curve_bezier, input, 0),
                crate::bezier::CurveModel::Points => sample_curve(&b.curve, input, &[]),
            } * physical.signum();
            let pressed =
                value.abs() > (b.threshold - if state.pressed { 0.05 } else { 0. }).max(0.);
            if pressed && !state.pressed {
                state.latched = !state.latched;
                state.phase = 0.;
            }
            if !pressed {
                state.phase = 0.;
            } else {
                state.phase = (state.phase + dt) % (b.turbo_ms / 1000.);
            }
            state.pressed = pressed;
            let on = match b.mode {
                BindingMode::Hold => pressed,
                BindingMode::Toggle => state.latched,
                BindingMode::Turbo => pressed && state.phase < b.turbo_ms / 2000.,
            };
            if on {
                if let Some(pin) = b.output.strip_prefix("pad:") {
                    self.motion_pad.push((
                        pin.into(),
                        if b.mode == BindingMode::Hold {
                            if pin.contains("stick_")
                                && (pin.ends_with("_x") || pin.ends_with("_y"))
                            {
                                value
                            } else {
                                value.abs()
                            }
                        } else {
                            1.
                        },
                    ));
                } else {
                    for output in crate::bindings::output_chord(&b.output).unwrap() {
                        if let Some(delta) = crate::bindings::wheel_delta(output) {
                            if !state.emitting {
                                for (v, d) in self.frame.scroll.iter_mut().zip(delta) {
                                    *v += d;
                                }
                            }
                        } else {
                            self.motion_held.insert(output.into());
                        }
                    }
                }
            }
            state.emitting = on;
        }
    }

    pub fn begin_trial_turn(&mut self, scale: f32, target: Option<GyroOutput>) -> Result<()> {
        if self.measuring.is_some() {
            bail!("请先结束或取消当前转角测量");
        }
        let gyro = &self.profile.gyro;
        let output = target.unwrap_or(gyro.output);
        if output != gyro.output && !(gyro.flick_available() && output == gyro.flick_output()) {
            bail!("校准所用的映射已改变，请重新打开校准悬浮窗。");
        }
        let valid = match output {
            GyroOutput::Mouse => scale.is_finite() && scale > 0. && scale <= 10000.,
            GyroOutput::RightStick => (30.0..=1440.0).contains(&scale),
            GyroOutput::Ds4Imu | GyroOutput::DualSenseImu => bail!("传感器直通由游戏处理，无需校准游戏转角。"),
        };
        if !valid {
            bail!("校准数值超出允许范围");
        }
        if output == GyroOutput::RightStick && self.physical_pad.is_none() {
            bail!("请先启用虚拟手柄输出");
        }
        self.clear_gyro_motion();
        self.clock.reset();
        self.clear_turn_output();
        self.clear_flick_output();
        self.frame.mouse_delta = [0.; 2];
        self.cancel_radial();
        self.measuring = Some("trial".into());
        self.trial_scale = Some(scale);
        self.motion.measurement_mode();
        self.motion.telemetry.measuring = self.measuring.clone();
        // Reuse the normal timed-turn/count conversion and right-stick angle
        // budget. Mouse movement is spread over one second, not a giant packet.
        self.turns.push(PendingTurn {
            degrees: 360.,
            seconds: if output == GyroOutput::Mouse { 1. } else { 0. },
            output: if output == GyroOutput::Mouse {
                AimOutput::Mouse
            } else {
                AimOutput::RightStick
            },
        });
        self.update_pad();
        Ok(())
    }

    fn restore_measurement_scale(&mut self) {
        let params = &mut self.gyro.graph.nodes[1].params;
        params.insert("scale".into(), json!(self.profile.gyro.counts_per_degree));
        params.insert(
            "stick_out_dps".into(),
            json!(self.profile.gyro.stick_full_scale_dps),
        );
    }

    pub fn begin_measurement_at_scale(&mut self, axis: &str, scale: Option<f32>) -> Result<()> {
        if let Some(scale) = scale {
            let valid = match self.profile.gyro.output {
                GyroOutput::Mouse => scale.is_finite() && scale > 0. && scale <= 10000.,
                GyroOutput::RightStick => (30.0..=1440.0).contains(&scale),
                GyroOutput::Ds4Imu | GyroOutput::DualSenseImu => bail!("传感器直通由游戏处理，无需校准游戏转角。"),
            };
            if !valid {
                bail!("校准数值超出允许范围");
            }
        }
        self.begin_measurement(axis)?;
        self.measurement_scale = scale;
        if let Some(scale) = scale {
            let key = if self.profile.gyro.output == GyroOutput::Mouse {
                "scale"
            } else {
                "stick_out_dps"
            };
            self.gyro.graph.nodes[1]
                .params
                .insert(key.into(), json!(scale));
        }
        Ok(())
    }

    pub fn begin_measurement(&mut self, axis: &str) -> Result<()> {
        if self.profile.gyro.uses_sensor_passthrough() {
            bail!("传感器直通由游戏处理，无需校准游戏转角。");
        }
        if self.measuring.is_some() {
            bail!("请先结束或取消当前转角测量");
        }
        if !["yaw", "pitch"].contains(&axis)
            || !self.profile.gyro.enabled
            || self.profile.gyro.motion.mode != MotionMode::Pointer
            || self.paused()
        {
            bail!("转角测量需要启用角速度瞄准模式，并选择水平或垂直轴");
        }
        self.clear_gyro_motion();
        self.clock.reset();
        self.clear_turn_output();
        self.clear_flick_output();
        self.cancel_radial();
        self.measuring = Some(axis.into());
        self.motion.measurement_mode();
        self.gyro.graph.nodes[1]
            .params
            .insert("cal_measure".into(), json!(axis));
        self.gyro.graph.nodes[1].params.insert(
            "cal_output".into(),
            json!(if self.profile.gyro.output == GyroOutput::Mouse {
                "mouse"
            } else {
                "stick"
            }),
        );
        self.motion.telemetry.measuring = self.measuring.clone();
        self.refresh_sticks(self.stick_time, true);
        self.eval_controls(false, self.action_time_ns);
        Ok(())
    }
    pub fn is_measuring(&self) -> bool {
        self.measuring.is_some()
    }
    pub fn practice_camera_rate(&self) -> [f32; 2] {
        self.frame.pad.map_or([0.; 2], |pad| self.jsm.camera_rate(Vec2::new(
            axis_from_i16(pad.right_x), axis_from_i16(pad.right_y),
        )).to_array())
    }

    pub fn compensated_right_travel(&self, fraction: f32) -> Option<f32> {
        self.jsm.probe_right_travel(fraction)
    }
    pub fn reset_pose(&mut self) {
        self.clear_gyro_motion();
        self.clock.reset();
        if self.measuring.is_some() {
            self.motion.telemetry.measurement_error = Some("测量期间姿态已重置，请重新测量".into());
        }
    }
    pub fn end_measurement(&mut self) -> Option<GameAngleMeasurement> {
        let axis = self.measuring.take()?;
        if self.trial_scale.take().is_some() {
            self.clear_turn_output();
            self.frame.mouse_delta = [0.; 2];
        }
        let gyro = &self.profile.gyro;
        let result = GameAngleMeasurement {
            axis,
            degrees: self.motion.telemetry.measured_degrees,
            peak: self.motion.telemetry.measurement_peak,
            error: self.motion.telemetry.measurement_error.clone(),
            output: gyro.output,
            scale: self.measurement_scale.take().unwrap_or(match gyro.output {
                GyroOutput::Mouse => gyro.counts_per_degree,
                GyroOutput::RightStick => gyro.stick_full_scale_dps,
                GyroOutput::Ds4Imu | GyroOutput::DualSenseImu => return None,
            }),
        };
        self.restore_measurement_scale();
        self.gyro.graph.nodes[1].params.remove("cal_measure");
        self.gyro.state.clear();
        self.gyro_stick = Vec2::ZERO;
        self.clock.reset();
        self.motion.telemetry.measuring = None;
        self.refresh_sticks(self.stick_time, true);
        let flick = &self.profile.gyro.motion.flick;
        self.flick_snapshot_blocked =
            flick.enabled && self.stick_value_radial(flick.stick).length() >= self.jsm.flick_threshold();
        self.eval_controls(false, self.action_time_ns);
        Some(result)
    }

    fn add_jsm_mouse(&mut self, bus: Vec2) {
        for (i, value) in [bus.x, -bus.y].into_iter().enumerate() {
            self.frame.mouse_delta[i] += f64::from(value);
            self.mouse_total[i] += f64::from(value);
        }
    }

    fn advance_jsm_output(&mut self, dt: f32) {
        let gesture = (self.flick_active() && !self.flick_snapshot_blocked)
            .then(|| {
                let f = &self.profile.gyro.motion.flick;
                let v = self.stick_value_radial(f.stick);
                if f.enabled { v } else { self.profile.stick_curves.tuning(f.stick == Stick::Left).apply(v) }
            });
        let carrier = self.mapped_pad().map_or(Vec2::ZERO, |pad| {
            Vec2::new(axis_from_i16(pad.right_x), axis_from_i16(pad.right_y))
        });
        let mouse = self.jsm.output(dt, gesture, carrier);
        self.add_jsm_mouse(mouse);
    }

    fn advance_turns(&mut self, dt: f32) {
        self.turn_stick = 0.;
        let mouse_scale = self
            .trial_scale
            .unwrap_or(self.profile.gyro.counts_per_degree);
        self.turns.retain_mut(|t| {
            let step = if t.seconds <= dt {
                t.degrees
            } else {
                t.degrees * dt / t.seconds
            };
            t.degrees -= step;
            t.seconds = (t.seconds - dt).max(0.);
            if t.output != AimOutput::RightStick {
                self.frame.mouse_delta[0] += f64::from(step * mouse_scale);
            }
            if t.output != AimOutput::Mouse {
                self.turn_stick_owed += step;
            }
            t.seconds > 0.
        });
        self.update_pad();
        let owed = self.turn_stick_owed;
        if owed != 0. {
            let base = self.frame.pad.map_or(0., |p| axis_from_i16(p.right_x));
            let cap = self
                .trial_scale
                .unwrap_or(self.profile.gyro.stick_full_scale_dps)
                * dt;
            let room = (1. - base * owed.signum()).max(0.) * cap;
            let emit = owed.abs().min(room) * owed.signum();
            self.turn_stick = emit / cap;
            self.turn_stick_owed -= emit;
            self.update_pad();
        }
    }

    fn tick_input(&mut self, now_ns: u64) {
        self.refresh_sticks(now_ns as f64 / 1e9, true);
        self.eval_controls(true, now_ns);
        self.advance_touch(self.action_time_ns, false);
        self.observe_flick_sample();
        self.flick_axis_packet = None;
    }

    /// Advance mapping timers through a drained input timestamp. Returns
    /// whether the frame contains an output change to dispatch now.
    pub fn advance_input(&mut self, now_ns: u64) -> bool {
        self.clear_frame_deltas();
        // The watermark is read before pumping SDL. A control report in that
        // poll may already have advanced controls, touch and action timers to
        // a later instant. Do not evaluate the graph twice at zero elapsed time.
        if now_ns != 0 && now_ns <= self.action_time_ns {
            self.observe_flick_sample();
            self.flick_axis_packet = None;
            return false;
        }
        let previous_held = self.held_revision;
        let previous_pad = self.frame.pad;
        self.tick_input(now_ns);
        self.held_revision != previous_held
            || self.frame.pad != previous_pad
            || self.frame.scroll != [0; 2]
            || self.frame.mouse_delta != [0.; 2]
    }

    /// Combined tick for callers supplying a single input and output clock.
    pub fn advance(&mut self, dt: f32, now_ns: u64) -> &Frame {
        self.clear_frame_deltas();
        if dt.is_finite() && dt > 0. && dt <= 0.05 {
            let input_ns = if now_ns == 0 {
                let elapsed_ns = (f64::from(dt) * 1e9).round() as u64;
                self.action_time_ns.saturating_add(elapsed_ns)
            } else {
                now_ns
            };
            self.tick_input(input_ns);
        }
        self.tick_output(dt, now_ns)
    }

    /// Advance continuous output without deciding gestures ahead of SDL.
    pub fn advance_output(&mut self, dt: f32, now_ns: u64) -> &Frame {
        self.clear_frame_deltas();
        self.tick_output(dt, now_ns)
    }

    fn tick_output(&mut self, dt: f32, now_ns: u64) -> &Frame {
        if self.trial_scale.is_some() {
            if !dt.is_finite() || dt <= 0. || dt > 0.05 {
                self.motion.telemetry.measurement_error =
                    Some("试转时输出时序中断，请重新试转。".into());
            }
            if self.motion.telemetry.measurement_error.is_some() {
                self.clear_turn_output();
                self.update_pad();
            } else if self.turns.is_empty() && self.turn_stick_owed == 0. {
                // Keep the last emitted axis for its full output interval,
                // then release it on the following tick.
                self.end_measurement();
            } else {
                self.advance_turns(dt);
            }
            return &self.frame;
        }
        let accel_stale = matches!(self.frame.imu, ImuState::Sample(_))
            && self.fresh_accel(now_ns).is_none();
        if accel_stale
            || self
            .last_stick_gyro_ns
            .is_some_and(|last| now_ns.checked_sub(last).is_none_or(|age| age >= MAX_GAP_NS))
        {
            self.clock.reset();
            self.clear_gyro_motion();
            if self.measuring.is_some() {
                self.motion.telemetry.measurement_error = Some("体感采样超时，请重新测量".into());
            }
        }
        if !dt.is_finite() || dt <= 0. || dt > 0.05 {
            for state in &mut self.action_states {
                state.elapsed = 0.;
            }
            self.clear_flick_output();
            // A missed report cancels old rates. The FIFO sample clock already
            // detects sensor outages independently of display or output stalls.
            self.jsm.clear_rate();
            let f = &self.profile.gyro.motion.flick;
            self.flick_snapshot_blocked = f.enabled && self.stick_value_radial(f.stick).length() >= self.jsm.flick_threshold();
            self.clear_turn_output();
            self.update_pad();
            return &self.frame;
        }
        for &i in &self.controls.repeats {
            let action = &self.mapped_actions[i];
            let state = &mut self.action_states[i];
            let pins = self.action_pins[i].selected(state);
            if !state.active || !state.repeat_armed {
                continue;
            }
            if let Some(ms) = action.repeat_ms {
                let period = ms as f32 / 1000.;
                state.elapsed += dt;
                if state.elapsed >= period {
                    let count = (state.elapsed / period).floor() as i32;
                    state.elapsed %= period;
                    if let Some(delta) = pins.wheel {
                        self.pending_wheel = true;
                        for (i, d) in delta.into_iter().enumerate() {
                            self.frame.scroll[i] += d * count;
                            state.pending_scroll[i] += d * count;
                        }
                    }
                }
            }
        }
        // A pure controller profile already composed its absolute state on
        // the input edge. Still process timeouts and repeats above, and keep
        // the native mixer running for gated gyro and standalone flick.
        if !self.profile.gyro.enabled && !self.profile.gyro.flick_available()
            && self.measuring.is_none() && self.jsm.right.is_none()
            && self.turns.is_empty() && self.turn_stick_owed == 0. && self.turn_stick == 0.
        {
            self.advance_stick_mouse(dt);
            return &self.frame;
        }
        if self.measuring.is_none() && !self.profile.gyro.uses_sensor_passthrough() {
            self.advance_jsm_output(dt);
        }
        self.advance_turns(dt);
        self.advance_stick_mouse(dt);
        &self.frame
    }

    fn advance_stick_mouse(&mut self, dt: f32) {
        let options = &self.profile.stick_mouse;
        if self.measuring.is_some() || !options.enabled {
            return;
        }
        let left = options.stick == "left";
        let (stick, pin) = if left {
            (Stick::Left, "left_stick")
        } else {
            (Stick::Right, "right_stick")
        };
        // Use the editable bus, which already reflects calibration, handoff
        // masks and measurement. The native RWS integrator still runs per tick.
        let input = match self.signals.get_pin(SOURCE, pin) {
            Some(Signal::Vec2(v)) if self.flick_source_block() != Some(stick) => *v,
            _ => Vec2::ZERO,
        };
        let mut delta = self.stick_mouse.tick(input, dt);
        let tuning = self.profile.stick_curves.tuning(left);
        let full = options.speed * dt;
        if full > 0. && tuning != Default::default() {
            delta = tuning.apply(delta / full) * full;
        }
        self.frame.mouse_delta[0] += f64::from(delta.x);
        self.frame.mouse_delta[1] -= f64::from(delta.y);
    }
}
