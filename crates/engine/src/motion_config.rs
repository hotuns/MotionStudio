//! User-facing motion settings. Physical units are degrees, seconds and g.
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};

macro_rules! choices {
    ($name:ident, $first:ident $(, $rest:ident)*) => {
        #[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { #[default] $first, $($rest),* }
    };
}
choices!(Space, PitchYaw, PitchRoll, YawPlusRoll, Player, PlayerLean, World, WorldLean);
impl Space {
    pub fn uses_gravity(self) -> bool {
        matches!(self, Self::Player | Self::PlayerLean | Self::World | Self::WorldLean)
    }
}
choices!(MotionMode, Pointer, Steering, StickRotation);
choices!(FilterAxis, Both, Horizontal, Vertical);
impl FilterAxis {
    pub fn mask(self) -> [bool; 2] {
        [self != Self::Vertical, self != Self::Horizontal]
    }
    pub fn select(self, original: glam::Vec2, processed: glam::Vec2) -> glam::Vec2 {
        match self {
            Self::Both => processed,
            Self::Horizontal => glam::Vec2::new(processed.x, original.y),
            Self::Vertical => glam::Vec2::new(original.x, processed.y),
        }
    }
}
choices!(Smoothing, Ema, Decay, OneEuro);
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ButtonStability {
    pub enabled: bool,
    pub inputs: Vec<String>,
    pub axis: FilterAxis,
    pub press: bool,
    pub release: bool,
    pub strength: f32,
    pub hold_ms: f32,
    pub recover_ms: f32,
    #[serde(skip_serializing)]
    pub history_ms: f32,
    #[serde(skip_serializing)]
    pub early_exit: bool,
    #[serde(skip_serializing, rename = "until_release")]
    pub legacy_until_release: bool,
    // Accept transient development profiles without re-enabling the old global lock.
    #[serde(skip_serializing, rename = "click_lock")]
    pub legacy_click_lock: bool,
    #[serde(skip_serializing, rename = "click_lock_ms")]
    pub legacy_click_ms: u16,
}
impl Default for ButtonStability {
    fn default() -> Self {
        Self {
            enabled: false, inputs: vec!["right_shoulder".into()], axis: FilterAxis::Both,
            press: true, release: true, strength: 0.8, hold_ms: 25., recover_ms: 35.,
            history_ms: 20., early_exit: true, legacy_until_release: false, legacy_click_lock: false, legacy_click_ms: 0,
        }
    }
}
choices!(Curve, Linear, Natural, Power, Quadratic, Sigmoid, Jump, Custom, Bezier);
choices!(EdgeMode, Off, Ramp, Momentum, Both);
choices!(Stick, Right, Left);
choices!(AimOutput, Mouse, RightStick, Both);
choices!(FlickDestination, Follow, Mouse, RightStick);
choices!(Suppress, Full, Deadzone, Off);
choices!(BindingMode, Hold, Toggle, Turbo);
choices!(FlickSnap, None, Four, Eight);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct MotionConfig {
    pub button_stability: ButtonStability,
    pub space: Space,
    pub mode: MotionMode,
    pub hold_angles: [f32; 3],
    pub roll_contribution: f32,
    pub invert_x: bool,
    pub reset_input: Option<String>,
    pub neutral_input: Option<String>,
    pub steering_range: f32,
    pub steering_exclude_y: bool,
    pub recenter_strength: f32,
    pub reset_ease_ms: f32,
    pub drift_correction: bool,
    pub smooth_axis: FilterAxis,
    pub euro_axis: FilterAxis,
    pub idle_axis: FilterAxis,
    pub snap_axis: FilterAxis,
    pub brake_axis: FilterAxis,
    pub script_axis: FilterAxis,
    pub smoothing: Smoothing,
    pub decay_threshold: f32,
    pub one_euro_cutoff: f32,
    pub one_euro_beta: f32,
    pub angle_snap: f32,
    pub angle_snap_ease: bool,
    pub brake_strength: f32,
    pub brake_threshold: f32,
    pub cutoff_dps: f32,
    pub recovery_ms: f32,
    pub noise_gate: f32,
    pub edge: Edge,
    pub rotation: Rotation,
    /// Counter-steer boost: when the left stick points against the final screen
    /// yaw velocity, raise only that half-axis. Starts strictly above the
    /// configurable threshold and follows the active left stick curve shape.
    /// Lives inside `gyro.motion`, so layers that override other gyro leaves
    /// inherit it through the recursive merge; a layer can still override it.
    #[serde(skip_serializing_if = "LeftStickOppositeGain::is_default")]
    pub left_stick_opposite_gain: LeftStickOppositeGain,
    pub flick: Flick,
    pub trackball: Trackball,
    pub bindings: Vec<MotionBinding>,
    pub turns: Vec<TurnBinding>,
    pub custom_filters: Vec<motion_filters::FilterConfig>,
}
impl Default for MotionConfig {
    fn default() -> Self {
        Self {
            space: Space::PitchYaw,
            mode: MotionMode::Pointer,
            hold_angles: [0.0; 3],
            roll_contribution: 0.0,
            invert_x: false,
            reset_input: None,
            neutral_input: None,
            steering_range: 30.0,
            steering_exclude_y: false,
            recenter_strength: 0.0,
            reset_ease_ms: 250.0,
            drift_correction: false,
            button_stability: Default::default(),
            smooth_axis: FilterAxis::Both,
            euro_axis: FilterAxis::Both,
            idle_axis: FilterAxis::Both,
            snap_axis: FilterAxis::Both,
            brake_axis: FilterAxis::Both,
            script_axis: FilterAxis::Both,
            smoothing: Smoothing::Ema,
            decay_threshold: 60.0,
            one_euro_cutoff: 6.0,
            one_euro_beta: 0.3,
            angle_snap: 0.0,
            angle_snap_ease: false,
            brake_strength: 0.0,
            brake_threshold: 25.0,
            cutoff_dps: 0.0,
            recovery_ms: 0.0,
            noise_gate: 0.0,
            edge: Edge::default(),
            rotation: Rotation::default(),
            left_stick_opposite_gain: LeftStickOppositeGain::default(),
            flick: Flick::default(),
            trackball: Trackball::default(),
            bindings: vec![],
            turns: vec![],
            custom_filters: vec![],
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Edge {
    pub mode: EdgeMode,
    pub zone: f32,
    pub blend: f32,
    pub ramp: f32,
    pub max_dps: f32,
    pub momentum: f32,
    pub decay_s: f32,
    pub gyro_keep: f32,
    pub horizontal_only: bool,
}
impl Default for Edge {
    fn default() -> Self {
        Self {
            mode: EdgeMode::Off,
            zone: 30.0,
            blend: 15.0,
            ramp: 30.0,
            max_dps: 180.0,
            momentum: 1.0,
            decay_s: 0.0,
            gyro_keep: 1.0,
            horizontal_only: true,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Rotation {
    pub stick: Stick,
    pub sensitivity: f32,
    pub deadzone: f32,
    pub smooth_ms: f32,
    pub relative: bool,
    pub return_ms: f32,
    pub takeover: bool,
    pub takeover_dps: f32,
    pub outer: f32,
}
impl Default for Rotation {
    fn default() -> Self {
        Self {
            stick: Stick::Right,
            sensitivity: 1.0,
            deadzone: 0.2,
            smooth_ms: 0.0,
            relative: false,
            return_ms: 250.0,
            takeover: false,
            takeover_dps: 10.0,
            outer: 0.9,
        }
    }
}
/// Horizontal yaw sensitivity boost while the left stick pushes against the
/// gyro turn. Off by default; only the final screen yaw (`velocity.x`) is
/// scaled, after acceleration and `after_builtin` scripts. Pitch is untouched.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct LeftStickOppositeGain {
    pub enabled: bool,
    pub max_gain: f32,
    /// Effective processed left-stick direction-pin amplitude (0..1) above which
    /// the boost starts. Compared strictly (`u > threshold`), like actions.
    pub threshold: f32,
    /// While the boost is actually active on a half-axis (`factor > 1` and the
    /// stick opposes the final screen yaw), exclude the x acceleration
    /// multiplier from that side: `x *= factor / accel_gain_x`. Defaults to
    /// true (the v3 behavior); `false` keeps the older stacking behavior
    /// `x *= factor` on top of the accelerated rate. Inactive samples are
    /// identical either way. Always serialized when the section is written so
    /// an enabled config states the user's choice explicitly; configs without
    /// this key load as `true`.
    #[serde(default = "default_suppress_accel")]
    pub suppress_accel: bool,
}
fn default_suppress_accel() -> bool {
    true
}
impl Default for LeftStickOppositeGain {
    fn default() -> Self {
        Self { enabled: false, max_gain: 2.0, threshold: 0.5, suppress_accel: true }
    }
}
/// Whether the processed left stick x pushes against the final screen yaw
/// velocity. Both sides are signed: stick right (+) opposes yaw left (-), and
/// vice versa. Centred stick, zero output and non-finite values never oppose.
pub(crate) fn left_stick_opposes_turn(stick_x: f32, velocity_x: f32) -> bool {
    stick_x.is_finite()
        && velocity_x.is_finite()
        && stick_x != 0.0
        && velocity_x != 0.0
        && stick_x.is_sign_positive() != velocity_x.is_sign_positive()
}
impl LeftStickOppositeGain {
    pub fn is_default(&self) -> bool {
        !self.enabled && self.max_gain == 2.0 && self.threshold == 0.5 && self.suppress_accel
    }
    /// Gain for a left-stick movement amplitude `u` (the same processed
    /// left_stick_left/right direction-pin value an action threshold compares).
    /// Below or at `threshold` the multiplier is 1. Above it, the post-threshold
    /// progress `s=(u-T)/(1-T)` runs through the active left stick curve shape
    /// `shape(s)`; t is clamped to 0..1 and the multiplier rises continuously
    /// from 1 at the threshold to `max_gain` at full travel. The caller decides
    /// whether the final yaw velocity opposes the stick direction.
    pub fn factor(&self, amplitude: f32, shape: impl Fn(f32) -> f32) -> f32 {
        if !self.enabled || !self.max_gain.is_finite() || !amplitude.is_finite() || !self.threshold.is_finite() {
            return 1.0;
        }
        let threshold = self.threshold.clamp(0.0, 0.95);
        if amplitude <= threshold {
            return 1.0;
        }
        let progress = ((amplitude - threshold) / (1.0 - threshold)).clamp(0.0, 1.0);
        let curve = shape(progress);
        if !curve.is_finite() {
            return 1.0;
        }
        let t = curve.clamp(0.0, 1.0);
        1.0 + (self.max_gain - 1.0) * t
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Flick {
    pub destination: FlickDestination,
    pub enabled: bool,
    pub only: bool,
    pub rotate_only: bool,
    pub rotate_smooth_override: f32,
    pub snap_mode: FlickSnap,
    pub snap_strength: f32,
    pub snap_range_deg: f32,
    pub standalone: bool,
    pub stick: Stick,
    #[serde(rename = "output", skip_serializing)]
    _legacy_output: serde::de::IgnoredAny,
    pub enable_input: Option<String>,
    pub pause_input: Option<String>,
    pub deadzone: f32,
    pub release_ratio: f32,
    pub time_exponent: f32,
    pub disengage_ms: f32,
    pub smooth_ms: f32,
    pub forward_deadzone: f32,
    pub release_ease: f32,
    pub stabilise_ms: f32,
    pub speed_gate_ms: f32,
    pub slow_lock: bool,
    pub suppress: Suppress,
    pub stick_aim: bool,
    pub aim_sensitivity: f32,
    pub max_dps: f32,
    pub vertical_ratio: f32,
}
impl Default for Flick {
    fn default() -> Self {
        Self {
            destination: FlickDestination::Follow,
            enabled: false,
            only: false,
            rotate_only: false,
            rotate_smooth_override: -1.0,
            snap_mode: FlickSnap::None,
            snap_strength: 1.0,
            snap_range_deg: 45.0,
            standalone: false,
            stick: Stick::Right,
            _legacy_output: serde::de::IgnoredAny,
            enable_input: None,
            pause_input: None,
            deadzone: 0.9,
            release_ratio: 0.5,
            time_exponent: 0.0,
            disengage_ms: 10.0,
            smooth_ms: 100.0,
            forward_deadzone: 0.0,
            release_ease: 0.5,
            stabilise_ms: 0.0,
            speed_gate_ms: 0.0,
            slow_lock: false,
            suppress: Suppress::Full,
            stick_aim: false,
            aim_sensitivity: 1.0,
            max_dps: 360.0,
            vertical_ratio: 1.0,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Trackball {
    pub horizontal_input: Option<String>,
    pub vertical_input: Option<String>,
    pub decay: f32,
}
impl Default for Trackball {
    fn default() -> Self {
        Self {
            horizontal_input: None,
            vertical_input: None,
            decay: 1.0,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct MotionBinding {
    pub name: String,
    pub input: String,
    pub output: String,
    pub range: f32,
    pub threshold: f32,
    pub mode: BindingMode,
    pub turbo_ms: f32,
    pub curve: Vec<[f32; 2]>,
    #[serde(skip_serializing_if = "crate::bezier::CurveModel::is_points")]
    pub curve_model: crate::bezier::CurveModel,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub curve_bezier: Vec<[f32; 2]>,
}
impl Default for MotionBinding {
    fn default() -> Self {
        Self {
            name: "倾斜动作".into(),
            input: "imu_tilt_left".into(),
            output: "key:Q".into(),
            range: 45.0,
            threshold: 0.4,
            mode: BindingMode::Hold,
            turbo_ms: 100.0,
            curve: vec![[0.0, 0.0], [1.0, 1.0]],
            curve_model: Default::default(),
            curve_bezier: Vec::new(),
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TurnBinding {
    pub name: String,
    pub input: String,
    pub degrees: f32,
    pub duration_ms: f32,
    pub output: AimOutput,
}
impl Default for TurnBinding {
    fn default() -> Self {
        Self {
            name: "转身".into(),
            input: "right_stick_click".into(),
            degrees: 180.0,
            duration_ms: 100.0,
            output: AimOutput::Mouse,
        }
    }
}

/// Local, per-device calibration in the SDL sensor frame. The mounting matrix is
/// a proper rotation, applied equally to the gyro and accelerometer.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SensorCalibration {
    pub accel_offset: [f32; 3],
    pub accel_scale: [f32; 3],
    pub gyro_sign: [f32; 3],
    pub accel_sign: [f32; 3],
    pub mounting: [f32; 9],
    pub gyro_noise_dps: f32,
    pub accel_noise_g: f32,
    pub accel_faces: [[Option<f32>; 2]; 3],
}
impl Default for SensorCalibration {
    fn default() -> Self {
        Self {
            accel_offset: [0.0; 3],
            accel_scale: [1.0; 3],
            gyro_sign: [1.0; 3],
            accel_sign: [1.0; 3],
            mounting: [1., 0., 0., 0., 1., 0., 0., 0., 1.],
            gyro_noise_dps: 0.0,
            accel_noise_g: 0.0,
            accel_faces: [[None; 2]; 3],
        }
    }
}
pub fn range(name: &str, v: f32, lo: f32, hi: f32) -> Result<()> {
    if !v.is_finite() || v < lo || v > hi {
        bail!("{name} 需为 {lo}–{hi}");
    }
    Ok(())
}
pub fn points(name: &str, p: &[[f32; 2]], max_x: f32, max_y: f32) -> Result<()> {
    if p.len() < 2 || p.len() > 32 {
        bail!("{name} 需包含 2–32 个控制点");
    }
    for (i, pt) in p.iter().enumerate() {
        range(name, pt[0], 0.0, max_x)?;
        range(name, pt[1], 0.0, max_y)?;
        if i > 0 && pt[0] <= p[i - 1][0] {
            bail!("{name} 的横坐标必须严格递增");
        }
    }
    Ok(())
}
impl SensorCalibration {
    pub fn validate(&self) -> Result<()> {
        for v in self.accel_offset {
            range("加速度偏移", v, -5.0, 5.0)?;
        }
        for v in self.accel_scale {
            range("加速度比例", v, 0.5, 2.0)?;
        }
        for v in self.accel_faces.iter().flatten().flatten() {
            range("六面校准读数", *v, -20., 20.)?;
        }
        for v in self.gyro_sign.into_iter().chain(self.accel_sign) {
            if v != 1.0 && v != -1.0 {
                bail!("传感器方向必须为 +1 或 -1");
            }
        }
        let m = glam::Mat3::from_cols_array(&self.mounting).transpose();
        if !m.is_finite()
            || (m.determinant() - 1.0).abs() > 0.02
            || (m.transpose() * m - glam::Mat3::IDENTITY)
                .to_cols_array()
                .iter()
                .any(|v| v.abs() > 0.02)
        {
            bail!("安装方向矩阵必须为正交旋转矩阵");
        }
        range("陀螺仪噪声底", self.gyro_noise_dps, 0.0, 20.0)?;
        range("加速度噪声底", self.accel_noise_g, 0.0, 1.0)
    }
}
impl MotionConfig {
    pub fn needs_accel(&self) -> bool {
        self.aim_needs_accel() || self.drift_correction || self.recenter_strength > 0.0
    }
    pub(crate) fn aim_needs_accel(&self) -> bool {
        self.space.uses_gravity()
            || self
                .bindings
                .iter()
                .any(|b| !b.input.starts_with("imu_gyro_"))
            || self
                .custom_filters
                .iter()
                .any(|filter| filter.enabled && filter.requires_accel)
    }
    pub fn validate(&self) -> Result<()> {
        motion_filters::validate_configs(&self.custom_filters)?;
        let guard = &self.button_stability;
        if guard.inputs.len() > 8 || guard.inputs.iter().any(|key| input_pin(key).is_none())
            || (guard.enabled && (guard.inputs.is_empty() || !(guard.press || guard.release))) {
            bail!("Invalid button stabilization triggers");
        }
        range("扰动抑制强度", guard.strength, 0., 1.)?;
        range("扰动抑制时间", guard.hold_ms, 1., 500.)?;
        range("扰动恢复时间", guard.recover_ms, 0., 120.)?;
        use crate::profile::{input_pin, valid_output};
        for input in [
            &self.reset_input,
            &self.neutral_input,
            &self.trackball.horizontal_input,
            &self.trackball.vertical_input,
            &self.flick.enable_input,
            &self.flick.pause_input,
        ]
        .into_iter()
        .flatten()
        {
            if input_pin(input).is_none() {
                bail!("未知体感控制按键：{input}");
            }
        }
        if self.flick.pause_input.is_some() && self.flick.enable_input.is_some() {
            bail!("拨动的按住开启和按住暂停不能同时设置");
        }
        if self.flick.only && self.flick.rotate_only {
            bail!("仅拨动和仅转动不能同时启用");
        }
        if !self.flick.rotate_smooth_override.is_finite() {
            bail!("外圈转动平滑阈值必须是有限数值");
        }
        for angle in self.hold_angles {
            range("握持角度", angle, -180.0, 180.0)?;
        }
        for (n, v, lo, hi) in [
            ("横滚贡献", self.roll_contribution, -100., 100.),
            ("姿态满杆角度", self.steering_range, 1., 180.),
            ("回中强度", self.recenter_strength, 0., 4.),
            ("回中时间", self.reset_ease_ms, 0., 2000.),
            ("衰减平滑阈值", self.decay_threshold, 0.1, 2000.),
            ("One Euro 截止频率", self.one_euro_cutoff, 0.01, 100.),
            ("One Euro 速度系数", self.one_euro_beta, 0., 10.),
            ("角度吸附", self.angle_snap, 0., 45.),
            ("减速刹车", self.brake_strength, 0., 1.),
            ("刹车阈值", self.brake_threshold, 0.01, 1000.),
            ("死区", self.cutoff_dps, 0., 100.),
            ("截止恢复时间", self.recovery_ms, 0., 1000.),
            ("噪声底宽度", self.noise_gate, 0., 10.),
            ("惯性衰减", self.trackball.decay, 0., 20.),
            ("边缘角度", self.edge.zone, 0., 170.),
            ("边缘过渡", self.edge.blend, 0., 170.),
            ("边缘提速区间", self.edge.ramp, 0., 170.),
            ("边缘最大速度", self.edge.max_dps, 0., 4000.),
            ("边缘惯性", self.edge.momentum, 0., 10.),
            ("边缘惯性衰减", self.edge.decay_s, 0., 30.),
            ("边缘体感保留", self.edge.gyro_keep, 0., 1.),
            ("旋转灵敏度", self.rotation.sensitivity, 0.01, 100.),
            ("旋转死区", self.rotation.deadzone, 0., 0.95),
            ("方向稳定", self.rotation.smooth_ms, 0., 1000.),
            ("相对回归时间", self.rotation.return_ms, 0., 5000.),
            ("接管速度", self.rotation.takeover_dps, 0., 2000.),
            ("外圈交还阈值", self.rotation.outer, 0.05, 1.),
            ("左摇杆反向增益强度", self.left_stick_opposite_gain.max_gain, 1.0, 3.0),
            ("左摇杆反向增益触发阈值", self.left_stick_opposite_gain.threshold, 0.0, 0.95),
            ("拨动死区", self.flick.deadzone, 0.05, 1.),
            ("拨动追踪下限比例", self.flick.release_ratio, 0., 1.),
            ("拨动退出延时", self.flick.disengage_ms, 0., 60.),
            ("拨动时间", self.flick.smooth_ms, 0., 2000.),
            ("拨动时间指数", self.flick.time_exponent, 0., 2.),
            ("拨动角度吸附强度", self.flick.snap_strength, 0., 1.),
            ("吸附角度范围", self.flick.snap_range_deg, 0., 45.),
            (
                "拨动缓出强度",
                self.flick.release_ease,
                0.,
                flexinput_engine::eval::MAX_FLICK_RELEASE_EASE,
            ),
            ("正前方死角", self.flick.forward_deadzone, 0., 180.),
            ("拨动稳定", self.flick.stabilise_ms, 0., 1000.),
            ("拨动判定时间", self.flick.speed_gate_ms, 0., 2000.),
            ("摇杆瞄准倍率", self.flick.aim_sensitivity, 0.01, 100.),
            ("摇杆最大转速", self.flick.max_dps, 1., 4000.),
            ("摇杆纵向比例", self.flick.vertical_ratio, 0.01, 10.),
        ] {
            range(n, v, lo, hi)?;
        }
        if self.mode == MotionMode::StickRotation
            && (self.flick.enabled || self.flick.stick_aim)
            && self.rotation.stick == self.flick.stick
        {
            bail!("体感旋转与拨动／摇杆瞄准不能同时使用同一摇杆");
        }
        if self.mode != MotionMode::Pointer && self.edge.mode != EdgeMode::Off {
            bail!("边缘转向需要选择角速度瞄准模式");
        }
        if self.rotation.takeover && self.rotation.outer <= self.rotation.deadzone {
            bail!("外圈交还阈值必须高于旋转死区");
        }
        if self.bindings.len() > 64 || self.turns.len() > 32 {
            bail!("体感动作最多 64 个，定角转身最多 32 个");
        }
        for b in &self.bindings {
            if b.name.trim().is_empty()
                || flexinput_core::imu::imu_pin(&b.input).is_none()
                || !(valid_output(&b.output)
                    || b.output
                        .strip_prefix("pad:")
                        .is_some_and(|p| crate::profile::PAD_PINS.contains(&p)))
            {
                bail!("无效体感动作：{}", b.name);
            }
            range("动作范围", b.range, 0.01, 4000.)?;
            range("动作阈值", b.threshold, 0., 0.99)?;
            range("连发周期", b.turbo_ms, 20., 2000.)?;
            points("动作曲线", &b.curve, 1., 1.)?;
            b.curve_model.validate(crate::bezier::Domain::Action, &b.curve_bezier)?;
        }
        for b in &self.turns {
            if b.name.trim().is_empty() || input_pin(&b.input).is_none() {
                bail!("无效转身动作：{}", b.name);
            }
            range("转身角度", b.degrees, -720., 720.)?;
            range("转身时间", b.duration_ms, 0., 5000.)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod opposite_gain_tests {
    use super::*;

    fn on(max_gain: f32, threshold: f32) -> LeftStickOppositeGain {
        LeftStickOppositeGain { enabled: true, max_gain, threshold, suppress_accel: true }
    }
    fn linear(g: &LeftStickOppositeGain, u: f32) -> f32 {
        g.factor(u, |s| s)
    }
    fn close(value: f32, expected: f32) {
        assert!((value - expected).abs() < 1e-6, "{value} != {expected}");
    }

    #[test]
    fn defaults_are_off_with_two_times_maximum_and_half_threshold() {
        let g = LeftStickOppositeGain::default();
        assert!(!g.enabled);
        assert_eq!(g.max_gain, 2.0);
        assert_eq!(g.threshold, 0.5);
        assert!(g.suppress_accel, "acceleration exclusion is the default (v3 behavior)");
        assert!(g.is_default());
        assert_eq!(linear(&g, 1.0), 1.0, "off never boosts");
        assert!(!LeftStickOppositeGain { threshold: 0.4, ..g }.is_default());
        assert!(!LeftStickOppositeGain { suppress_accel: false, ..g }.is_default());
    }

    #[test]
    fn suppress_accel_serialization_round_trips_and_legacy_sections_default_to_true() {
        // Default section is skipped entirely when serializing the profile.
        let default_toml = toml::to_string(&MotionConfig::default()).unwrap();
        assert!(!default_toml.contains("left_stick_opposite_gain"), "default section is not written: {default_toml}");
        assert_eq!(LeftStickOppositeGain::default().suppress_accel, true);
        // Enabled old config without `suppress_accel` loads as true and writes it.
        let legacy: LeftStickOppositeGain = toml::from_str("enabled = true
max_gain = 2.5
threshold = 0.1
").unwrap();
        assert!(legacy.enabled && legacy.suppress_accel);
        assert_eq!(legacy.max_gain, 2.5);
        assert_eq!(legacy.threshold, 0.1);
        assert!(!legacy.is_default());
        let written = toml::to_string(&legacy).unwrap();
        assert!(written.contains("suppress_accel = true"), "enabled section writes the switch: {written}");
        assert_eq!(toml::from_str::<LeftStickOppositeGain>(&written).unwrap(), legacy);
        // Explicitly off round-trips as false and is not mistaken for default.
        let stacked = LeftStickOppositeGain { suppress_accel: false, ..legacy };
        assert!(!stacked.is_default());
        let written = toml::to_string(&stacked).unwrap();
        assert!(written.contains("suppress_accel = false"), "{written}");
        assert_eq!(toml::from_str::<LeftStickOppositeGain>(&written).unwrap(), stacked);
        // Disabled but the user turned the switch off: kept so the choice survives.
        let off_no_suppress = LeftStickOppositeGain { enabled: false, suppress_accel: false, ..Default::default() };
        assert!(!off_no_suppress.is_default());
        let written = toml::to_string(&off_no_suppress).unwrap();
        assert!(written.contains("suppress_accel = false"));
        assert_eq!(toml::from_str::<LeftStickOppositeGain>(&written).unwrap(), off_no_suppress);
        // A config predating the switch that lacks the whole table stays the default.
        assert_eq!(toml::from_str::<LeftStickOppositeGain>("").unwrap(), LeftStickOppositeGain::default());
    }

    #[test]
    fn only_a_stick_push_against_the_final_turn_opposes() {
        assert!(left_stick_opposes_turn(1.0, -1.0));
        assert!(left_stick_opposes_turn(-1.0, 1.0));
        assert!(!left_stick_opposes_turn(1.0, 1.0));
        assert!(!left_stick_opposes_turn(-1.0, -1.0));
        assert!(!left_stick_opposes_turn(0.0, 1.0));
        assert!(!left_stick_opposes_turn(1.0, 0.0));
        assert!(!left_stick_opposes_turn(f32::NAN, 1.0));
        assert!(!left_stick_opposes_turn(1.0, f32::NAN));
    }

    #[test]
    fn threshold_is_strict_and_linear_curve_gives_the_chosen_ramp() {
        let g = on(2.0, 0.5);
        // At or below the threshold: no boost, including exactly 0.5.
        for u in [0.0, 0.1, 0.4999, 0.5] {
            assert_eq!(linear(&g, u), 1.0, "u={u}");
        }
        // Above 0.5: s=(u-0.5)/0.5, k=1+s for max_gain 2 and linear shape.
        close(linear(&g, 0.55), 1.1);
        close(linear(&g, 0.6), 1.2);
        close(linear(&g, 0.75), 1.5);
        close(linear(&g, 0.8), 1.6);
        close(linear(&g, 0.9), 1.8);
        close(linear(&g, 1.0), 2.0);
        close(linear(&g, 1.5), 2.0);
    }

    #[test]
    fn threshold_zero_degrades_to_v1_and_max_gain_scales_the_ramp() {
        let v1 = on(2.0, 0.0);
        for u in [0.0, 0.01, 0.1, 0.6, 0.75, 1.0] {
            close(linear(&v1, u), 1.0 + u);
        }
        close(on(3.0, 0.5).factor(0.75, |s| s), 1.0 + 2.0 * 0.5);
        close(on(2.5, 0.5).factor(0.6, |s| s), 1.0 + 1.5 * 0.2);
        close(on(3.0, 0.95).factor(1.0, |s| s), 3.0);
        close(on(3.0, 0.95).factor(0.95, |s| s), 1.0);
        assert_eq!(linear(&on(1.0, 0.5), 1.0), 1.0);
    }

    #[test]
    fn curve_shape_is_applied_to_post_threshold_progress_and_clamped() {
        let g = on(2.0, 0.5);
        // Quadratic shape: s=0.2 at u=0.6 -> t=0.04 -> k=1.04.
        close(g.factor(0.6, |s| s * s), 1.04);
        // s=0.5 at u=0.75 -> t=0.25 -> k=1.25.
        close(g.factor(0.75, |s| s * s), 1.25);
        // A shape outside 0..1 is clamped: negative -> 0 (k=1), >1 -> 1 (k=max).
        close(g.factor(0.6, |_| -0.5), 1.0);
        close(g.factor(0.6, |_| 2.0), 2.0);
        // Non-finite shape output falls back to no boost rather than poisoning rate.
        assert_eq!(g.factor(0.6, |_| f32::NAN), 1.0);
        close(g.factor(0.6, |s| s * s), 1.04);
    }

    #[test]
    fn non_finite_inputs_and_bad_bounds_stay_safe() {
        let g = on(2.0, 0.5);
        assert_eq!(g.factor(f32::NAN, |s| s), 1.0);
        assert_eq!(g.factor(f32::INFINITY, |s| s), 1.0);
        assert_eq!(g.factor(0.75, |s| s), 1.5);
        assert_eq!(on(f32::NAN, 0.5).factor(1.0, |s| s), 1.0);
        assert_eq!(on(2.0, f32::NAN).factor(1.0, |s| s), 1.0);
    }

    #[test]
    fn max_gain_and_threshold_ranges_are_validated() {
        for (gain, ok) in [(1.0, true), (2.0, true), (3.0, true), (0.99, false), (3.01, false), (f32::NAN, false), (f32::INFINITY, false)] {
            let m = MotionConfig {
                left_stick_opposite_gain: LeftStickOppositeGain { enabled: true, max_gain: gain, threshold: 0.5, ..Default::default() },
                ..Default::default()
            };
            assert_eq!(m.validate().is_ok(), ok, "max_gain {gain}");
        }
        for (threshold, ok) in [(0.0, true), (0.5, true), (0.95, true), (-0.01, false), (0.96, false), (1.0, false), (f32::NAN, false)] {
            let m = MotionConfig {
                left_stick_opposite_gain: LeftStickOppositeGain { enabled: true, max_gain: 2.0, threshold, ..Default::default() },
                ..Default::default()
            };
            assert_eq!(m.validate().is_ok(), ok, "threshold {threshold}");
        }
    }
}
