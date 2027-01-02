use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const BUTTONS: &[&str] = &[
    "south",
    "east",
    "west",
    "north",
    "back",
    "guide",
    "start",
    "left_stick_click",
    "right_stick_click",
    "left_shoulder",
    "right_shoulder",
    "dpad_up",
    "dpad_down",
    "dpad_left",
    "dpad_right",
    "misc1",
    "right_paddle1",
    "left_paddle1",
    "right_paddle2",
    "left_paddle2",
    "touchpad",
    "misc2",
    "misc3",
    "misc4",
    "misc5",
    "misc6",
    "cap_l", "cap_r", "grip_l", "grip_r",
];
pub const BUTTON_PINS: &[&str] = &[
    "btn_south",
    "btn_east",
    "btn_west",
    "btn_north",
    "btn_back",
    "btn_guide",
    "btn_start",
    "btn_ls",
    "btn_rs",
    "btn_lb",
    "btn_rb",
    "dpad_up",
    "dpad_down",
    "dpad_left",
    "dpad_right",
    "btn_misc1",
    "btn_rp1",
    "btn_lp1",
    "btn_rp2",
    "btn_lp2",
    "btn_touchpad",
    "btn_misc2",
    "btn_misc3",
    "btn_misc4",
    "btn_misc5",
    "btn_misc6",
    "btn_cap_l", "btn_cap_r", "btn_grip_l", "btn_grip_r",
];
pub const AXES: &[&str] = &[
    "left_stick_x",
    "left_stick_y",
    "right_stick_x",
    "right_stick_y",
    "left_trigger",
    "right_trigger",
];
pub const DIRECTIONS: &[&str] = &[
    "left_stick_left",
    "left_stick_right",
    "left_stick_up",
    "left_stick_down",
    "right_stick_left",
    "right_stick_right",
    "right_stick_up",
    "right_stick_down",
];
/// Inner disc, whole outer ring, then its four native sectors clockwise from up.
pub const STICK_ZONE_PINS: [[&str; 10]; 2] = [
    [
        "left_stick_inner", "left_stick_outer", "left_stick_outer_up",
        "left_stick_outer_right", "left_stick_outer_down", "left_stick_outer_left",
        "left_stick_inner_up", "left_stick_inner_right",
        "left_stick_inner_down", "left_stick_inner_left",
    ],
    [
        "right_stick_inner", "right_stick_outer", "right_stick_outer_up",
        "right_stick_outer_right", "right_stick_outer_down", "right_stick_outer_left",
        "right_stick_inner_up", "right_stick_inner_right",
        "right_stick_inner_down", "right_stick_inner_left",
    ],
];
pub const TOUCH_PINS: &[&str] = &["touch1_active", "touch2_active"];
pub const PAD_PINS: &[&str] = &[
    "btn_south",
    "btn_east",
    "btn_west",
    "btn_north",
    "btn_back",
    "btn_guide",
    "btn_start",
    "btn_ls",
    "btn_rs",
    "btn_lb",
    "btn_rb",
    "dpad_up",
    "dpad_down",
    "dpad_left",
    "dpad_right",
    "left_stick_x",
    "left_stick_y",
    "right_stick_x",
    "right_stick_y",
    "left_trigger",
    "right_trigger",
];

pub fn input_pin(input: &str) -> Option<&str> {
    BUTTONS
        .iter()
        .position(|&b| b == input)
        .map(|i| BUTTON_PINS[i])
        .or_else(|| AXES.contains(&input).then_some(input))
        .or_else(|| {
            crate::controller_input::TRIGGER_STAGE_PINS
                .contains(&input)
                .then_some(input)
        })
        .or_else(|| DIRECTIONS.contains(&input).then_some(input))
        .or_else(|| {
            STICK_ZONE_PINS.iter().any(|pins| pins.contains(&input)).then_some(input)
        })
        .or_else(|| (crate::touchpad::SWIPE_PINS.contains(&input) || crate::touchpad::steam::PINS.contains(&input) || crate::touchpad::zones::PINS.contains(&input)).then_some(input))
        .or(match input {
            "touch1" => Some("touch1_active"),
            "touch2" => Some("touch2_active"),
            _ => None,
        })
}
/// Simultaneously held controls, using SDL's screen-down axis convention.
pub fn pressed_inputs(buttons: &[bool], axes: &[f32; 6], threshold: f32) -> Vec<String> {
    pressed_input_names(buttons, axes, threshold).map(String::from).collect()
}

/// The high-rate shortcut reader only needs borrowed pin names. UI capture
/// owns its strings, but only when recording an actual press.
pub fn pressed_input_names<'a>(
    buttons: &'a [bool],
    axes: &'a [f32; 6],
    threshold: f32,
) -> impl Iterator<Item = &'static str> + 'a {
    let digital = BUTTONS.iter().copied().zip(buttons).filter_map(|(name, down)| down.then_some(name));
    digital.chain(axes.iter().copied().enumerate().filter_map(move |(index, value)| {
        if !value.is_finite() {
            return None;
        }
        match index {
            0 if value < -threshold => Some("left_stick_left"),
            0 if value > threshold => Some("left_stick_right"),
            1 if value < -threshold => Some("left_stick_up"),
            1 if value > threshold => Some("left_stick_down"),
            2 if value < -threshold => Some("right_stick_left"),
            2 if value > threshold => Some("right_stick_right"),
            3 if value < -threshold => Some("right_stick_up"),
            3 if value > threshold => Some("right_stick_down"),
            4 if value > threshold => Some("left_trigger"),
            5 if value > threshold => Some("right_trigger"),
            _ => None,
        }
    }))
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub schema_version: u32,
    pub name: String,
    #[serde(default, deserialize_with = "deserialize_gamepad_target")]
    pub virtual_gamepad: GamepadTarget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gamepad_bindings: Option<Vec<crate::gamepad_bindings::GamepadBinding>>,
    #[serde(default = "default_deadzone")]
    pub stick_deadzone: f32,
    #[serde(default)]
    pub input: crate::controller_input::InputConfig,
    #[serde(default)]
    pub feedback: crate::feedback::FeedbackConfig,
    #[serde(default)]
    pub touchpad: crate::touchpad::TouchpadConfig,
    #[serde(default)]
    pub stick_mouse: StickMouse,
    #[serde(default)]
    pub gyro: Gyro,
    #[serde(default)]
    pub actions: Vec<Action>,
    #[serde(default)]
    pub trigger_stages: crate::controller_input::TriggerStagesConfig,
    #[serde(default)]
    pub stick_zones: StickZones,
    #[serde(default)]
    pub stick_curves: crate::stick_curves::StickCurves,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stick_rebound_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<crate::layers::Layer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer_reset_input: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub radial_menus: Vec<crate::engine::radial::Menu>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct StickZones {
    // None keeps the pre-0.21.3 shared boundary, including its release hysteresis.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_inner: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_inner: Option<f32>,
    pub left_outer: f32,
    pub right_outer: f32,
    pub hysteresis: f32,
}
impl Default for StickZones {
    fn default() -> Self {
        Self {
            left_inner: None,
            right_inner: None,
            left_outer: 0.85,
            right_outer: 0.85,
            hysteresis: 0.05,
        }
    }
}
impl StickZones {
    pub(crate) fn boundaries(&self, side: usize, previous: StickRegion) -> [f32; 2] {
        let outer = [self.left_outer, self.right_outer][side];
        let inner = [self.left_inner, self.right_inner][side].unwrap_or(outer);
        let exit = if previous == StickRegion::Outer { outer - self.hysteresis } else { outer };
        if inner >= outer {
            return [exit, exit];
        }
        // Keep the neutral band reachable even if narrower than the configured buffer.
        let hi = exit.max(inner);
        let lo = match previous {
            StickRegion::Outer | StickRegion::Normal => inner - self.hysteresis.min(inner * 0.5),
            _ => inner,
        };
        [lo, hi]
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StickRegion {
    #[default]
    Center,
    Normal,
    Inner,
    Outer,
}
impl StickRegion {
    pub fn input(self, side: usize) -> Option<&'static str> {
        let pins = STICK_ZONE_PINS.get(side)?;
        match self {
            Self::Center | Self::Normal => None,
            Self::Inner => Some(pins[0]),
            Self::Outer => Some(pins[1]),
        }
    }
}
fn default_deadzone() -> f32 {
    0.12
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GamepadTarget {
    #[default]
    None,
    #[serde(rename = "xbox_360")]
    Xbox360,
    #[serde(rename = "dualshock_4")]
    DualShock4,
    #[serde(rename = "dualsense")]
    DualSense,
}

fn deserialize_gamepad_target<'de, D>(de: D) -> Result<GamepadTarget, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Value {
        Target(GamepadTarget),
        Legacy(bool),
    }
    Ok(match Value::deserialize(de)? {
        Value::Target(target) => target,
        Value::Legacy(true) => GamepadTarget::Xbox360,
        Value::Legacy(false) => GamepadTarget::None,
    })
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Gyro {
    pub enabled: bool,
    /// Accepted on import from builds that offered an engine selector.
    #[serde(rename = "aim_engine", skip_serializing)]
    pub legacy_aim_engine: LegacyAimEngine,
    #[serde(skip_serializing_if = "JsmResponse::is_default")]
    pub jsm_response: JsmResponse,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_stick_curve: Option<crate::stick_response::RightStickCurve>,
    pub output: GyroOutput,
    pub activation: String,
    pub activation_mode: GyroActivationMode,
    pub activation_threshold: f32,
    pub pause_input: Option<String>,
    pub counts_per_degree: f32,
    pub stick_full_scale_dps: f32,
    pub sensitivity: f32,
    pub vertical_ratio: f32,
    pub invert_y: bool,
    pub timestamp_source: TimestampSource,
    pub smoothing_ms: f32,
    pub noise_threshold: f32,
    pub acceleration: GyroAcceleration,
    #[serde(skip_serializing_if = "ImuFilter::is_default")]
    pub ds4_imu_filter: ImuFilter,
    pub motion: crate::motion_config::MotionConfig,
}
impl Gyro {
    pub fn uses_sensor_passthrough(&self) -> bool {
        matches!(self.output, GyroOutput::Ds4Imu | GyroOutput::DualSenseImu)
    }

    pub fn needs_accel(&self) -> bool {
        if self.uses_jsm_aim() {
            return self.motion.aim_needs_accel();
        }
        self.uses_sensor_passthrough() || self.motion.needs_accel()
    }

    pub fn uses_jsm_aim(&self) -> bool {
        !self.uses_sensor_passthrough() && self.motion.mode == crate::motion_config::MotionMode::Pointer
    }

    pub fn flick_output(&self) -> GyroOutput {
        use crate::motion_config::FlickDestination;
        match self.motion.flick.destination {
            FlickDestination::Follow => self.output,
            FlickDestination::Mouse => GyroOutput::Mouse,
            FlickDestination::RightStick => GyroOutput::RightStick,
        }
    }

    pub fn flick_available(&self) -> bool {
        let flick = &self.motion.flick;
        !self.uses_sensor_passthrough()
            && (self.enabled || flick.standalone)
            && (flick.enabled || flick.stick_aim)
    }
}
impl Default for Gyro {
    fn default() -> Self {
        let jsm = flexinput_engine::eval::JsmAimSettings::default();
        Self {
            enabled: false,
            legacy_aim_engine: LegacyAimEngine::default(),
            jsm_response: JsmResponse::default(),
            right_stick_curve: None,
            output: GyroOutput::Mouse,
            activation: "always".into(),
            activation_mode: GyroActivationMode::Hold,
            activation_threshold: 0.2,
            pause_input: None,
            counts_per_degree: jsm.real_world_calibration / jsm.in_game_sens,
            stick_full_scale_dps: 360.0,
            sensitivity: 1.0,
            vertical_ratio: 1.0,
            invert_y: false,
            timestamp_source: TimestampSource::Host,
            smoothing_ms: 0.0,
            noise_threshold: 0.0,
            acceleration: GyroAcceleration::default(),
            ds4_imu_filter: ImuFilter::default(),
            motion: Default::default(),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GyroOutput {
    #[default]
    Mouse,
    RightStick,
    Ds4Imu,
    #[serde(rename = "dualsense_imu")]
    DualSenseImu,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LegacyAimEngine {
    #[default]
    #[serde(alias = "jsm")]
    Studio,
}

/// Native defaults apply unless the profile has a legacy smoothing window or an override.
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct JsmResponse {
    pub auto_calibrate_gyro: bool,
    /// Local JSM axis flags (X=1, Y=2, Z=4). Omitted axes use the selected local preset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mouse_x_axes: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mouse_y_axes: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smoothing_enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smooth_time_ms: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smooth_threshold_dps: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decay_smoothing: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub one_euro: Option<bool>,
    pub cutoff_recovery_dps: f32,
    pub right_undeadzone_inner: f32,
    pub right_undeadzone_outer: f32,
    pub right_unpower: f32,
}

impl JsmResponse {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }

    pub(crate) fn validate(&self) -> Result<()> {
        use crate::motion_config::range;
        if self.mouse_x_axes.into_iter().chain(self.mouse_y_axes).any(|mask| mask > 7) {
            bail!("瞄准输入轴组合值需在 0 到 7 之间");
        }
        if let Some(time) = self.smooth_time_ms {
            range("平滑窗口", time, 0., 2000.)?;
        }
        if let Some(threshold) = self.smooth_threshold_dps {
            range("平滑阈值", threshold, 0., 2000.)?;
        }
        range("完全恢复转速", self.cutoff_recovery_dps, 0., 2000.)?;
        range("右摇杆内死区补偿", self.right_undeadzone_inner, 0., 0.99)?;
        range("右摇杆外死区补偿", self.right_undeadzone_outer, 0., 0.99)?;
        range("右摇杆响应指数", self.right_unpower, 0., 10.)?;
        if self.right_undeadzone_inner + self.right_undeadzone_outer >= 1. {
            bail!("右摇杆内外死区补偿之和必须小于 100%");
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct ImuFilter {
    pub smoothing_ms: f32,
    pub noise_gate: f32,
    pub use_custom_filters: bool,
}

impl ImuFilter {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }

    fn validate(&self) -> Result<()> {
        if !(0.0..=120.0).contains(&self.smoothing_ms) {
            bail!("Sensor smoothing must be between 0 and 120 ms");
        }
        if !(0.0..=5.0).contains(&self.noise_gate) {
            bail!("Sensor noise gate must be between 0 and 5");
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GyroActivationMode {
    #[default]
    Hold,
    Toggle,
}

/// Editor coordinates only. The runtime always samples the same gain points.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CurveEditorMode {
    Shape,
    Accel,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct GyroAcceleration {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub editor_mode: Option<CurveEditorMode>,
    pub fast_multiplier: f32,
    pub start_dps: f32,
    pub full_dps: f32,
    pub curve: crate::motion_config::Curve,
    pub natural_half: f32,
    pub power_reference: f32,
    pub power_exponent: f32,
    pub sigmoid_mid: f32,
    pub sigmoid_width: f32,
    pub jump_width: f32,
    pub points: Vec<[f32; 2]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bezier_points: Vec<[f32; 2]>,
}

impl Default for GyroAcceleration {
    fn default() -> Self {
        let jsm = flexinput_engine::eval::jsm_motion_curves::Settings::default();
        Self {
            editor_mode: None,
            fast_multiplier: 1.0,
            start_dps: 40.0,
            full_dps: 180.0,
            curve: Default::default(),
            natural_half: jsm.natural_vhalf,
            power_reference: jsm.power_vref,
            power_exponent: jsm.power_exponent,
            sigmoid_mid: jsm.sigmoid_mid,
            sigmoid_width: jsm.sigmoid_width,
            jump_width: jsm.jump_tau,
            points: vec![[0.0, 1.0], [180.0, 2.0]],
            bezier_points: Vec::new(),
        }
    }
}

impl GyroAcceleration {
    pub(crate) fn validate(&self) -> Result<()> {
        if !(1.0..=4.0).contains(&self.fast_multiplier)
            || !(0.0..=1000.0).contains(&self.start_dps)
            || !(1.0..=2000.0).contains(&self.full_dps)
            || self.full_dps <= self.start_dps
        {
            bail!("快速转动倍率需为 1–4，达到最高倍率的角速度需高于加速起点");
        }
        for (name, value, min, max) in [
            ("自然曲线半速", self.natural_half, 0.01, 4000.),
            ("幂曲线参考速度", self.power_reference, 0.01, 4000.),
            ("幂指数", self.power_exponent, 0.01, 10.),
            ("S 曲线中点", self.sigmoid_mid, 0., 4000.),
            ("S 曲线宽度", self.sigmoid_width, 0.01, 2000.),
            ("跳变宽度", self.jump_width, 0., 2000.),
        ] {
            crate::motion_config::range(name, value, min, max)?;
        }
        if self.curve == crate::motion_config::Curve::Bezier || !self.bezier_points.is_empty() {
            crate::bezier::Domain::Acceleration.validate(&self.bezier_points)?;
        }
        crate::motion_config::points("体感加速曲线", &self.points, 4000., 10.)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct StickMouse {
    pub enabled: bool,
    pub stick: String,
    pub speed: f32,
    pub deadzone: f32,
    pub exponent: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_points: Option<Vec<[f32; 2]>>,
    #[serde(skip_serializing_if = "crate::bezier::CurveModel::is_points")]
    pub response_model: crate::bezier::CurveModel,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub response_bezier: Vec<[f32; 2]>,
}
impl StickMouse {
    /// Point table supplied to FlexInput's radial vector response node.
    pub fn response_table(&self) -> Vec<[f32; 2]> {
        if self.response_model == crate::bezier::CurveModel::Bezier {
            return crate::bezier::table(&self.response_bezier);
        }
        self.response_points.clone().unwrap_or_else(|| {
            (0..=128)
                .map(|i| {
                    let x = i as f32 / 128.;
                    [x, x.powf(self.exponent)]
                })
                .collect()
        })
    }
}
impl Default for StickMouse {
    fn default() -> Self {
        Self {
            enabled: false,
            stick: "right".into(),
            speed: 1200.0,
            deadzone: 0.15,
            exponent: 1.6,
            response_points: None,
            response_model: Default::default(),
            response_bezier: Vec::new(),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TimestampSource {
    #[default]
    Host,
    Sensor,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Action {
    #[serde(default, skip_serializing_if = "CueStrength::off")]
    pub haptic: CueStrength,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub layer_cues: std::collections::BTreeMap<String, LayerCue>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cycle: bool,
    /// Stable only when referenced by a layer. Old profiles require no migration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    pub input: String,
    pub output: String,
    #[serde(default)]
    pub toggle: bool,
    #[serde(default = "default_threshold")]
    pub threshold: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat_ms: Option<u32>,
    #[serde(default)]
    pub trigger: Trigger,
    #[serde(default = "default_trigger_ms")]
    pub trigger_ms: u32,
    #[serde(default = "default_sustain")]
    pub sustain: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turbo_ms: Option<u32>,
    #[serde(default)]
    pub allow_simultaneous: bool,
    #[serde(default = "default_chord_wait_ms")]
    pub chord_wait_ms: u32,
    #[serde(default, skip_serializing_if = "crate::profile::zero_delay")]
    pub start_delay_ms: u32,
    #[serde(default, skip_serializing_if = "crate::profile::zero_delay")]
    pub end_delay_ms: u32,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CueStrength { #[default] Off, Low, Medium, High, Coil(crate::haptics::flydigi::Cue) }
impl CueStrength {
    pub fn off(&self) -> bool { *self == Self::Off }
    pub fn level(self) -> f32 { match self { Self::Off=>0., Self::Low=>0.18, Self::Medium=>0.4, Self::High=>0.7, Self::Coil(c)=>c.level() } }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct LayerCue { pub haptic: CueStrength, pub show_name: bool }
pub(crate) fn default_chord_wait_ms() -> u32 {
    80
}
pub(crate) fn zero_delay(ms: &u32) -> bool {
    *ms == 0
}

pub(crate) fn validate_output_delays(start: u32, end: u32) -> Result<()> {
    if start > 1000 || end > 1000 {
        bail!("延迟按下和延迟松开需为 0–1000 ms。");
    }
    Ok(())
}

pub(crate) fn validate_chord_wait(ms: u32) -> Result<()> {
    if ms > 500 {
        bail!("组合等待时间需为 0–500 ms");
    }
    Ok(())
}
pub(crate) fn default_trigger_ms() -> u32 {
    250
}
pub(crate) fn default_sustain() -> bool {
    true
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Trigger {
    #[default]
    Down,
    Short,
    Long,
    Double,
    OnPress,
    OnRelease,
}
impl Trigger {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Down => "down",
            Self::Short => "short",
            Self::Long => "long",
            Self::Double => "double",
            Self::OnPress => "on_press",
            Self::OnRelease => "on_release",
        }
    }
}
pub(crate) fn default_threshold() -> f32 {
    0.5
}

pub(crate) fn validate_activation(
    threshold: f32,
    trigger_ms: u32,
    turbo_ms: Option<u32>,
) -> Result<()> {
    if !(10..=5000).contains(&trigger_ms) || turbo_ms.is_some_and(|v| !(20..=2000).contains(&v)) {
        bail!("动作触发时间需为 10–5000 ms，连发周期需为 20–2000 ms");
    }
    if !threshold.is_finite() || !(0.0..1.0).contains(&threshold) {
        bail!("动作触发阈值必须在 0–1 之间（不含 1）");
    }
    Ok(())
}

pub fn valid_key(key: &str) -> bool {
    crate::keyboard::key(key).is_some()
}
pub fn valid_output(output: &str) -> bool {
    crate::bindings::output_chord(output).is_some()
}
impl Profile {
    // Select a capable device once, including sensors enabled only by overlays.
    pub fn layer_gyro_enabled(&self) -> bool {
        self.gyro.enabled || self.layers.iter().any(|layer| {
            layer.settings.get("gyro").and_then(|g| g.get("enabled"))
                .and_then(serde_json::Value::as_bool) == Some(true)
        })
    }

    pub fn layer_needs_accel(&self) -> bool {
        if !self.layer_gyro_enabled() { return false; }
        if self.gyro.needs_accel() { return true; }
        self.layers.iter().filter_map(|l| l.settings.get("gyro")).any(|patch| {
            let Ok(mut gyro) = serde_json::to_value(&self.gyro) else { return true };
            crate::layers::merge(&mut gyro, patch);
            serde_json::from_value::<Gyro>(gyro).is_ok_and(|g| g.needs_accel())
        })
    }

    pub fn has_sensor_passthrough(&self) -> bool {
        self.gyro.uses_sensor_passthrough()
            || self.layers.iter().any(|layer| {
                let output = layer.settings.get("gyro")
                    .and_then(|gyro| gyro.get("output"))
                    .and_then(serde_json::Value::as_str);
                matches!(output, Some("ds4_imu" | "dualsense_imu"))
            })
    }

    pub fn materialize_gamepad_bindings(&mut self) {
        if self.virtual_gamepad != GamepadTarget::None && self.gamepad_bindings.is_none() {
            self.gamepad_bindings = Some(crate::gamepad_bindings::standard_bindings(
                self.virtual_gamepad,
            ));
        }
    }

    pub fn load(path: &Path) -> Result<Self> {
        let text = std::fs::read_to_string(path)
            .with_context(|| format!("Read profile {}", path.display()))?;
        let mut profile: Self = toml::from_str(&text).context("Invalid profile TOML")?;
        profile.materialize_gamepad_bindings();
        profile.validate()?;
        Ok(profile)
    }
    pub fn validate(&self) -> Result<()> {
        if serde_json::to_vec(self)?.len() > 256 * 1024 {
            bail!("配置内容超过 256 KiB，请减少脚本或配置层中的重复内容");
        }
        if self.schema_version != 1 {
            bail!("Unsupported schema_version; expected 1");
        }
        if self.name.trim().is_empty() || self.name.chars().count() > 100 {
            bail!("配置名需为 1–100 个字符");
        }
        self.input.validate()?;
        crate::engine::radial::validate(&self.radial_menus)?;
        crate::gamepad_bindings::validate(self.gamepad_bindings.as_deref().unwrap_or_default())?;
        self.trigger_stages.validate()?;
        self.feedback.validate()?;
        self.touchpad.validate()?;
        if !self.stick_deadzone.is_finite() || !(0.0..0.95).contains(&self.stick_deadzone) {
            bail!("stick_deadzone must be between 0 and 0.95 (exclusive)");
        }
        if self.actions.len() > 128 {
            bail!("每个配置最多支持 128 个动作");
        }
        crate::layers::validate(self)?;
        self.stick_curves.validate()?;
        let z = &self.stick_zones;
        if self
            .stick_rebound_ms
            .is_some_and(|ms| !(10..=150).contains(&ms))
        {
            bail!("摇杆防回弹时间需为 10–150 ms");
        }
        if [z.left_outer, z.right_outer]
            .iter()
            .any(|v| !v.is_finite() || !(0.1..=1.).contains(v))
            || [(z.left_inner, z.left_outer), (z.right_inner, z.right_outer)]
                .iter().any(|(inner, outer)| inner.is_some_and(|v| !(0.0..=*outer).contains(&v)))
            || !z.hysteresis.is_finite()
            || !(0.0..=0.2).contains(&z.hysteresis)
            || z.hysteresis >= z.left_outer.min(z.right_outer)
        {
            bail!("摇杆内外圈阈值或回差无效");
        }
        let mut action_ids = std::collections::HashSet::new();
        for action in &self.actions {
            if let Some(id) = &action.id {
                if !crate::layers::valid_action_id(id) || !action_ids.insert(id) {
                    bail!("游戏动作标识无效或重复");
                }
            }
            validate_chord_wait(action.chord_wait_ms)?;
            validate_output_delays(action.start_delay_ms, action.end_delay_ms)?;
            validate_activation(action.threshold, action.trigger_ms, action.turbo_ms)?;
            if action.name.trim().is_empty()
                || crate::bindings::input_chord(&action.input).is_none()
                || crate::bindings::action_outputs(&action.output).is_none()
            {
                bail!("Invalid action: {:?}; use a supported input and key:SPACE / mouse:left style output", action);
            }
            if action.cycle && (action.toggle || action.turbo_ms.is_some() || action.output.contains("layer:") || !action.output.contains('+')) {
                bail!("Cycling requires 2–4 digital outputs without toggle, turbo or layer commands");
            }
            if let Some(ms) = action.repeat_ms {
                if !(20..=2000).contains(&ms)
                    || !crate::bindings::action_outputs(&action.output)
                        .unwrap()
                        .iter()
                        .any(|p| crate::bindings::wheel_delta(p).is_some())
                {
                    bail!(
                        "滚轮连续滚动间隔需为 20–2000 ms，且输出中需包含滚轮：{}",
                        action.name
                    );
                }
            }
        }
        let g = &self.gyro;
        // Layer validation checks this same rule for each resolved combination.
        match g.output {
            GyroOutput::Ds4Imu if self.virtual_gamepad != GamepadTarget::DualShock4 => {
                bail!("传感器直通需要选择虚拟 DualShock 4");
            }
            GyroOutput::DualSenseImu if self.virtual_gamepad != GamepadTarget::DualSense => {
                bail!("DualSense 传感器直通需要选择虚拟 DualSense（PS5）");
            }
            _ => {}
        }
        if g.enabled
            && !g.uses_sensor_passthrough()
            && g.motion.mode != crate::motion_config::MotionMode::Pointer
            && g.output != GyroOutput::RightStick
        {
            bail!("姿态控制和体感旋转模式需要选择虚拟右摇杆输出");
        }
        g.motion.validate()?;
        g.acceleration.validate()?;
        g.jsm_response.validate()?;
        if let Some(curve) = &g.right_stick_curve {
            curve.validate()?;
        }
        g.ds4_imu_filter.validate()?;
        let needs_pad = g.motion.mode != crate::motion_config::MotionMode::Pointer
            || g.motion
                .turns
                .iter()
                .any(|t| t.output != crate::motion_config::AimOutput::Mouse)
            || g.motion
                .bindings
                .iter()
                .any(|b| b.output.starts_with("pad:"));
        if g.enabled && needs_pad && self.virtual_gamepad == GamepadTarget::None {
            bail!("当前体感模式或动作需要选择虚拟手柄输出");
        }
        if ((g.enabled && g.output == GyroOutput::RightStick)
            || (g.flick_available() && g.flick_output() == GyroOutput::RightStick))
            && self.virtual_gamepad == GamepadTarget::None
        {
            bail!("体感或快速转向输出到右摇杆时，请先选择虚拟手柄。");
        }
        if !(30.0..=1440.0).contains(&g.stick_full_scale_dps) {
            bail!("满杆角速度需为 30–1440 °/s");
        }
        if !g.smoothing_ms.is_finite()
            || !(0.0..=50.0).contains(&g.smoothing_ms)
            || !g.noise_threshold.is_finite()
            || !(0.0..=5.0).contains(&g.noise_threshold)
        {
            bail!("平滑时间需为 0–50 ms，静止抑制需为 0–5 °/s");
        }
        let s = &self.stick_mouse;
        if !["left", "right"].contains(&s.stick.as_str())
            || !s.speed.is_finite()
            || !(1.0..=100000.0).contains(&s.speed)
            || !s.deadzone.is_finite()
            || !(0.0..0.95).contains(&s.deadzone)
            || !s.exponent.is_finite()
            || !(1.0..=4.0).contains(&s.exponent)
        {
            bail!("摇杆鼠标参数无效");
        }
        if let Some(points) = &s.response_points {
            // Linear knots are retained when a Bézier response is active.
            crate::motion_config::points("摇杆鼠标响应曲线", points, 1., 1.)?;
            if points.first() != Some(&[0., 0.]) || points.last() != Some(&[1., 1.]) {
                bail!("摇杆鼠标响应的起点和终点必须分别是 (0%, 0%) 和 (100%, 100%)。");
            }
        }
        s.response_model.validate(crate::bezier::Domain::StickMouse, &s.response_bezier)?;
        let activation_inputs = if g.activation == "always" {
            Vec::new()
        } else {
            crate::bindings::gyro_inputs(&g.activation)
                .ok_or_else(|| anyhow::anyhow!("Unknown gyro activation: {}", g.activation))?
        };
        if g.activation == "always" && g.activation_mode == GyroActivationMode::Toggle {
            bail!("按键切换体感需要指定开启按键");
        }
        if let Some(pause_input) = &g.pause_input {
            if crate::bindings::gyro_inputs(pause_input).is_none_or(|inputs| {
                inputs.iter().any(|input| activation_inputs.contains(input))
            }) {
                bail!("体感暂停按键必须有效，并与开启按键不同");
            }
        }
        for (name, v, max) in [
            ("counts_per_degree", g.counts_per_degree, 10000.0),
            ("sensitivity", g.sensitivity, 100.0),
            ("vertical_ratio", g.vertical_ratio, 10.0),
        ] {
            if !v.is_finite() || v <= 0.0 || v > max {
                bail!("{name} must be finite and in (0, {max}]");
            }
        }
        if !g.activation_threshold.is_finite() || !(0.0..1.0).contains(&g.activation_threshold) {
            bail!("Invalid gyro activation_threshold");
        }
        Ok(())
    }
}
