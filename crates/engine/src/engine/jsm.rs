//! Adapt Studio's editable profile and two clocks to the native JSM aiming pipeline.
use super::gamepad_motion::GamepadMotion;
use crate::{
    motion::{cc_settings, filter_sample, filter_screen_rate},
    motion_config::{Flick, FlickSnap, Smoothing, Space},
    profile::{Gyro, GyroOutput},
    stick_response::RightStickCurve,
    timing::SampleTime,
};
use flexinput_engine::eval::{jsm_aim as jsm, jsm_motion_curves};
use glam::{Vec2, Vec3};
use jsm::StickResponse;
use motion_filters::{FilterChain, Stage};
use std::collections::HashSet;

/// FlexInput calls speed_at for the thumb, then travel_at once after mixing.
/// With rate compensation off, only the thumb may be corrected before the sum.
/// `Native` keeps FlexInput's power/undeadzone response without its 1% startup
/// cutoff or zero-speed undeadzone parking so slow gyro turns stay continuous.
enum StickCarrier<'a> {
    CameraRates(&'a RightStickCurve),
    ThumbOnly(&'a RightStickCurve, f32),
    Native { inner: f32, livezone: f32, unpower: f32 },
}
impl StickCarrier<'_> {
    fn native(pad: &jsm::PadSettings) -> Option<Self> {
        let o = &pad.out[1];
        let livezone = 1. - o.undeadzone_outer - o.undeadzone_inner;
        (livezone > 0.).then_some(Self::Native {
            inner: o.undeadzone_inner,
            livezone,
            unpower: if o.unpower == 0. { 1. } else { o.unpower },
        })
    }
}
impl StickResponse for StickCarrier<'_> {
    fn speed_at(&self, travel: f32) -> f32 {
        match *self {
            Self::CameraRates(curve) if curve.linearize_stick => travel,
            Self::CameraRates(curve) => curve.speed_at(travel),
            Self::ThumbOnly(curve, scale) => curve.travel_at(travel * scale),
            Self::Native { inner, livezone, unpower } => {
                ((travel - inner) / livezone).clamp(0., 1.).powf(unpower)
            }
        }
    }
    fn travel_at(&self, speed: f32) -> f32 {
        match *self {
            Self::CameraRates(curve) => curve.travel_at(speed),
            Self::ThumbOnly(..) => speed,
            Self::Native { inner, livezone, unpower } => {
                if speed <= 0. {
                    0.
                } else {
                    inner + speed.min(1.).powf(1. / unpower) * livezone
                }
            }
        }
    }
}

#[derive(PartialEq)]
struct Settings {
    stability: crate::motion_config::ButtonStability,
    aim: jsm::Settings,
    motion: jsm::MotionSettings,
    script_axis: crate::motion_config::FilterAxis,
    curves: jsm_motion_curves::Settings,
    analog: jsm::AnalogSettings,
    pad: jsm::PadSettings,
    linearize_gyro: bool,
    right_stick_curve: Option<RightStickCurve>,
    gesture_mode: jsm::StickMode,
    stick_scale: f32,
    auto_calibrate: bool,
    fast_multiplier: f32,
    bezier_gain: Option<Vec<[f32; 2]>>,
}

fn axis_mask(bits: u8) -> jsm::AxisMask {
    jsm::AxisMask {
        x: bits & 1 != 0,
        y: bits & 2 != 0,
        z: bits & 4 != 0,
    }
}

fn flick_settings(f: &Flick) -> jsm::Settings {
    jsm::Settings {
        flick_time: f.smooth_ms / 1000.,
        flick_time_exponent: f.time_exponent,
        flick_deadzone_angle: f.forward_deadzone,
        flick_snap: match f.snap_mode {
            FlickSnap::None => jsm::SnapMode::None,
            FlickSnap::Four => jsm::SnapMode::Four,
            FlickSnap::Eight => jsm::SnapMode::Eight,
        },
        flick_snap_strength: f.snap_strength,
        flick_snap_range_deg: f.snap_range_deg,
        rotate_smooth_override: f.rotate_smooth_override,
        ..Default::default()
    }
}

// The physical source already rescaled travel above the inner deadzone.
fn flick_outer_dz(f: &Flick, inner: f32) -> f32 {
    ((1. - f.deadzone) / (1. - inner)).clamp(0., 1. - f32::EPSILON)
}

#[derive(serde::Serialize)]
pub struct FlickPreview {
    point: [f32; 2],
    reached: bool,
    angle: Option<f32>,
    target: Option<f32>,
    duration_ms: Option<f32>,
}

/// Stateless initial-edge prediction for a draft. UI coordinates are Y down
/// and positive clockwise. FlexInput receives Y up and turns counterclockwise.
pub fn preview_flick(
    f: &Flick,
    point: [f32; 2],
    inner: f32,
    center: [f32; 2],
    radial: &[f32],
    stick_dps: Option<f32>,
) -> FlickPreview {
    preview_shaped_flick(f, point, inner, center, radial, stick_dps, 0.)
}

pub fn preview_shaped_flick(
    f: &Flick,
    point: [f32; 2],
    inner: f32,
    center: [f32; 2],
    radial: &[f32],
    stick_dps: Option<f32>,
    square: f32,
) -> FlickPreview {
    use flexinput_engine::eval::{flick_time_scale, preview_stick, STICK_RADIAL_BUCKETS};
    let inner = inner.clamp(0., 1. - f32::EPSILON);
    let (calibrated, active) = preview_stick(
        Vec2::new(point[0], -point[1]),
        center.into(),
        radial.try_into().unwrap_or(&[1.; STICK_RADIAL_BUCKETS]),
        inner,
    );
    let active = crate::stick_curves::DeadzoneShape::new(inner, square).apply(active);
    let raw = (active.length_squared() > 0.).then(|| (-active.x).atan2(active.y));
    let settings = flick_settings(f);
    let turn = raw
        .filter(|_| !f.rotate_only && !f.stick_aim)
        .map(|a| settings.initial_flick_angle(a));
    FlickPreview {
        point: [calibrated.x, -calibrated.y],
        reached: active.length() >= 1. - flick_outer_dz(f, inner),
        angle: raw.map(|a| -a.to_degrees()),
        target: turn.map(|a| -a.to_degrees()),
        duration_ms: turn.map(|a| {
            if a == 0. {
                0.
            } else if let Some(speed) = stick_dps {
                1000. * jsm::Settings::stick_flick_time(a, speed)
            } else {
                1000. * settings.flick_time.max(1e-6) * flick_time_scale(a, settings.flick_time_exponent)
            }
        }),
    }
}

impl Settings {
    fn from_profile(g: &Gyro, inner_deadzone: f32) -> Self {
        let m = &g.motion;
        let f = &m.flick;
        let min_sens = (g.sensitivity, g.sensitivity * g.vertical_ratio);
        let fast = g.acceleration.fast_multiplier;
        let stick_speed = f.max_dps * f.aim_sensitivity;
        let response = &g.jsm_response;
        let legacy_smoothing = g.smoothing_ms > 0. && m.smoothing != Smoothing::OneEuro;
        let defaults = jsm::Settings::default();
        let window_ms = if legacy_smoothing {
            g.smoothing_ms
        } else {
            defaults.smooth_time * 1000.
        };
        let threshold = if legacy_smoothing {
            m.decay_threshold
        } else {
            defaults.smooth_threshold
        };
        let aim = jsm::Settings {
            min_sens,
            max_sens: (min_sens.0 * fast, min_sens.1 * fast),
            min_threshold: g.acceleration.start_dps,
            max_threshold: g.acceleration.full_dps,
            axis_x: if m.invert_x { -1. } else { 1. },
            axis_y: if g.invert_y { -1. } else { 1. },
            mouse_x_from: axis_mask(
                response
                    .mouse_x_axes
                    .unwrap_or(if m.space == Space::PitchRoll { 4 } else { 2 }),
            ),
            mouse_y_from: axis_mask(response.mouse_y_axes.unwrap_or(1)),
            real_world_calibration: g.counts_per_degree,
            smooth_time: if response.smoothing_enabled == Some(false) { 0. } else { response.smooth_time_ms.unwrap_or(window_ms) / 1000. },
            smooth_threshold: if response.smoothing_enabled == Some(false) { 0. } else { response.smooth_threshold_dps.unwrap_or(threshold) },
            cutoff_speed: m.cutoff_dps,
            cutoff_recovery: g.jsm_response.cutoff_recovery_dps,
            trackball_decay: m.trackball.decay,
            stick_sens: (stick_speed, stick_speed * f.vertical_ratio),
            ..flick_settings(f)
        };
        let motion = jsm::MotionSettings {
            space: match m.space {
                Space::PitchYaw | Space::PitchRoll => jsm::Space::Local,
                Space::YawPlusRoll => jsm::Space::YawPlusRoll,
                Space::Player => jsm::Space::PlayerTurn,
                Space::PlayerLean => jsm::Space::PlayerLean,
                Space::World => jsm::Space::WorldTurn,
                Space::WorldLean => jsm::Space::WorldLean,
            },
            local_axis_offset: m.hold_angles[0],
            ..Default::default()
        };
        let curves = jsm_motion_curves::Settings {
            decay_smoothing: response
                .decay_smoothing
                .unwrap_or(m.smoothing == Smoothing::Decay),
            one_euro_enabled: response
                .one_euro
                .unwrap_or(m.smoothing == Smoothing::OneEuro),
            one_euro_min_cutoff: m.one_euro_cutoff,
            one_euro_speed_coeff: m.one_euro_beta,
            roll_contribution: if m.space == Space::YawPlusRoll {
                m.roll_contribution
            } else {
                0.
            },
            ..cc_settings(g)
        };
        let dest = if g.output == GyroOutput::RightStick {
            jsm::Dest::RightStick
        } else {
            jsm::Dest::Mouse
        };
        let flick_dest = if !f.enabled && !f.stick_aim {
            dest
        } else if g.flick_output() == GyroOutput::RightStick {
            jsm::Dest::RightStick
        } else {
            jsm::Dest::Mouse
        };
        let mut pad = jsm::PadSettings {
            calibration: g.stick_full_scale_dps,
            gyro_dest: dest,
            flick_dest,
            ..Default::default()
        };
        pad.out[1].undeadzone_inner = g.jsm_response.right_undeadzone_inner;
        pad.out[1].undeadzone_outer = g.jsm_response.right_undeadzone_outer;
        pad.out[1].unpower = g.jsm_response.right_unpower;
        // Both inputs are already calibrated by the FlexInput physical source.
        // Slot 0 receives the chosen thumb. Slot 1 carries the Studio-mapped right
        // stick into JSM's rate mixer, including cross-stick and empty layouts.
        let mut analog = jsm::AnalogSettings::default();
        analog.left.inner_dz = 0.;
        analog.left.outer_dz = flick_outer_dz(f, inner_deadzone);
        analog.right.inner_dz = 0.;
        analog.right.outer_dz = 0.;
        analog.right.mode = if dest == jsm::Dest::RightStick || flick_dest == jsm::Dest::RightStick {
            jsm::StickMode::VirtualStick(1)
        } else {
            jsm::StickMode::Inert
        };
        let gesture_mode = if f.enabled {
            if f.rotate_only {
                jsm::StickMode::RotateOnly
            } else if f.only {
                jsm::StickMode::FlickOnly
            } else {
                jsm::StickMode::Flick
            }
        } else if f.stick_aim {
            if flick_dest == jsm::Dest::Mouse {
                jsm::StickMode::Aim
            } else {
                jsm::StickMode::VirtualStick(1)
            }
        } else {
            jsm::StickMode::Inert
        };
        Self {
            aim,
            motion,
            stability: m.button_stability.clone(),
            script_axis: m.script_axis,
            curves,
            analog,
            pad,
            linearize_gyro: g.right_stick_curve.as_ref().is_none_or(|c| c.linearize_gyro),
            right_stick_curve: RightStickCurve::configured(g),
            gesture_mode,
            stick_scale: stick_speed / pad.calibration,
            auto_calibrate: response.auto_calibrate_gyro,
            fast_multiplier: fast,
            bezier_gain: (g.acceleration.curve == crate::motion_config::Curve::Bezier)
                .then(|| g.acceleration.bezier_points.clone()),
        }
    }
}

/// Live inputs for the optional left-stick counter-steer boost. The Engine
/// computes `factor` from the active profile's threshold and cached
/// `stick_curves.left` shape; this hook only checks the final screen yaw
/// direction and applies it through the native post-curve `transform`, so the
/// acceleration curve and the speed it reads never see it.
#[derive(Clone, Copy, Debug)]
pub struct OppositeGain {
    /// Processed left stick x after calibration and deadzones (right positive).
    pub stick_x: f32,
    /// Multiplier earned by the processed direction-pin amplitude at this
    /// sample; 1 when disabled, below threshold, or on a flat curve point.
    pub factor: f32,
    /// Active-profile `left_stick_opposite_gain.suppress_accel` snapshot.
    /// `true` (default, v3): an activated half-axis excludes acceleration via
    /// `factor / accel_gain_x`. `false` (v2 stacking): only `factor` is applied
    /// and the accelerated rate stays underneath it.
    pub suppress_accel: bool,
}
impl Default for OppositeGain {
    fn default() -> Self {
        Self { stick_x: 0.0, factor: 1.0, suppress_accel: true }
    }
}
impl OppositeGain {
    /// Final post-acceleration, post-after_builtin horizontal adjustment.
    ///
    /// The v2 factor alone multiplies the already accelerated half-axis. In v3,
    /// while the boost actually activates on the side of the turn (`factor`
    /// strictly above 1 and the processed stick opposing the final screen yaw),
    /// remove the actual x acceleration multiplier reported by the native
    /// sample (`factor / accel_gain_x`). The final boosted axis is therefore
    /// the unaccelerated base sensitivity times `factor`, independent of the
    /// acceleration curve. The ratio may legitimately be below 1 and is never
    /// clamped. Pitch (`rate.y`) is never compensated and keeps its normal
    /// acceleration. Below threshold, at `factor == 1`, centred stick, same
    /// direction and zero output the original rate (and acceleration) stays.
    /// A non-finite `accel_gain_x`, or `|accel_gain_x| <= 1e-6`, divides by 1.
    ///
    /// `suppress_accel = false` restores the v2 stacking behavior only while
    /// the same activation condition holds: `x *= factor` on the accelerated
    /// rate (acceleration x gain). Inactive samples and pitch are identical
    /// for both switch values; `accel_gain_x` is not read at all.
    ///
    /// For the `after_builtin` path the native multiplier is measured before
    /// the user script. A linear script keeps the compensation exact (the
    /// script and `factor / gx` commute); a non-linear script is only a
    /// post-compensation approximation because `gx` is not its actual input
    /// scaling. The snapshot in the integration tests pins that approximation.
    pub fn scale(self, rate: Vec2, accel_gain_x: f32) -> Vec2 {
        let k = if self.factor > 1.0
            && crate::motion_config::left_stick_opposes_turn(self.stick_x, rate.x)
        {
            if !self.suppress_accel {
                self.factor
            } else {
                let gx = if accel_gain_x.is_finite() && accel_gain_x.abs() > 1e-6 {
                    accel_gain_x
                } else {
                    1.0
                };
                self.factor / gx
            }
        } else {
            1.0
        };
        Vec2::new(rate.x * k, rate.y)
    }
}

#[path = "button_stability.rs"]
mod button_stability;
pub(crate) struct JsmAim {
    guard: button_stability::Guard,
    settings: Settings,
    aim: jsm::Aim,
    motion: GamepadMotion,
    gravity: jsm::Gravity,
    analog: jsm::Analog,
    pad: jsm::Pad,
    actions: HashSet<jsm::GyroAction>,
    has_sample: bool,
    stick_active: bool,
    pending_flick: Option<Vec2>,
    pub right: Option<Vec2>,
}

impl JsmAim {
    pub fn new(g: &Gyro, inner_deadzone: f32) -> Self {
        Self {
            guard: Default::default(),
            settings: Settings::from_profile(g, inner_deadzone),
            aim: Default::default(),
            motion: Default::default(),
            gravity: Default::default(),
            analog: Default::default(),
            pad: Default::default(),
            actions: HashSet::with_capacity(2),
            has_sample: false,
            stick_active: false,
            pending_flick: None,
            right: None,
        }
    }

    pub fn configure(&mut self, g: &Gyro, inner_deadzone: f32) {
        let next = Settings::from_profile(g, inner_deadzone);
        if next.stability != self.settings.stability
            || next.aim.smooth_time != self.settings.aim.smooth_time
            || next.aim.smooth_threshold != self.settings.aim.smooth_threshold
            || next.curves.one_euro_enabled != self.settings.curves.one_euro_enabled
            || next.curves.decay_smoothing != self.settings.curves.decay_smoothing
            || next.motion.space != self.settings.motion.space
            || next.curves.smooth_axis != self.settings.curves.smooth_axis
            || next.curves.euro_axis != self.settings.curves.euro_axis
            || next.curves.idle_axis != self.settings.curves.idle_axis
            || next.curves.snap_axis != self.settings.curves.snap_axis
            || next.curves.brake_axis != self.settings.curves.brake_axis
            || next.script_axis != self.settings.script_axis
            || next.pad.gyro_dest != self.settings.pad.gyro_dest
            || next.aim.mouse_x_from != self.settings.aim.mouse_x_from
            || next.aim.mouse_y_from != self.settings.aim.mouse_y_from
        {
            self.clear_rate();
        }
        if next.linearize_gyro != self.settings.linearize_gyro
            || next.right_stick_curve != self.settings.right_stick_curve
        {
            self.right = None;
        }
        self.settings = next;
    }

    pub fn flick_threshold(&self) -> f32 {
        1. - self.settings.analog.left.outer_dz
    }

    pub fn flick_engaged(&self) -> bool {
        self.aim.flick_engaged(0)
    }

    pub fn clear_gyro(&mut self) {
        self.motion.reset();
        self.gravity = Default::default();
        self.clear_rate();
    }

    pub fn guard_buttons(&mut self, levels: [f32; 8], time: u64, live: bool) {
        self.guard.buttons(&self.settings.stability, levels, time, live);
    }

    pub fn clear_rate(&mut self) {
        self.guard.clear_motion();
        self.aim.reset_sampled_gyro();
        self.has_sample = false;
        self.right = None;
    }

    pub fn block_gyro(&mut self) {
        self.guard.clear_motion();
        self.aim.block_sampled_gyro();
        self.has_sample = false;
        self.right = None;
    }

    // A thumb can reach the rim and return between two output reports. Capture
    // its first complete vector when an SDL axis report closes. JSM still
    // owns snapping, hysteresis and the entire turn on the output clock.
    pub fn observe_flick(&mut self, thumb: Vec2) {
        if self.pending_flick.is_none()
            && !self.aim.flick_engaged(0)
            && matches!(
                self.settings.gesture_mode,
                jsm::StickMode::Flick | jsm::StickMode::FlickOnly
            )
            && thumb.length() >= self.flick_threshold()
        {
            self.pending_flick = Some(thumb);
        }
    }

    pub fn clear_stick(&mut self) {
        self.pending_flick = None;
        if self.stick_active {
            self.reset_sticks();
        }
    }

    pub fn reset_sticks(&mut self) {
        self.pending_flick = None;
        self.aim.reset_sticks();
        self.analog = Default::default();
        self.stick_active = false;
        self.right = None;
    }

    fn observe(&mut self, raw: Vec3, accel: Option<Vec3>, dt: f32) -> jsm::Gyro {
        let (gyro, gravity) = self
            .motion
            .sample(raw, accel, dt, self.settings.auto_calibrate);
        self.gravity = gravity;
        gyro
    }

    pub fn measurement_rate(&mut self, raw: Vec3, accel: Option<Vec3>, dt: f32) -> Vec2 {
        let gyro = self.observe(raw, accel, dt);
        let s = &self.settings;
        jsm::Aim::project_motion(&s.aim, &s.motion, &s.curves, self.gravity, gyro).into()
    }

    pub fn sample(
        &mut self,
        raw: Vec3,
        accel: Option<Vec3>,
        dt: f32,
        tracking: [bool; 2],
        active: bool,
        filters: Option<(&mut FilterChain, SampleTime)>,
        opposite: OppositeGain,
    ) -> Vec2 {
        let mut gyro = self.observe(raw, accel, dt);
        let s = &self.settings;
        self.actions.clear();
        if tracking[0] {
            self.actions.insert(jsm::GyroAction::TrackballX);
        }
        if tracking[1] {
            self.actions.insert(jsm::GyroAction::TrackballY);
        }
        self.has_sample = active;
        let gain = s.bezier_gain.as_deref()
            .map(|path| move |speed| crate::bezier::sample(path, speed, 0));
        let gain = gain.as_ref().map(|f| f as &dyn Fn(f32) -> f32);
        let host_ns = filters.as_ref().map_or(0, |(_, time)| time.host_ns);
        let project = |g| jsm::Aim::project_motion(&s.aim, &s.motion, &s.curves, self.gravity, g);
        let mut stabilize = |g: jsm::Gyro| {
            let live = project(g);
            if !active || !s.stability.enabled || s.stability.strength == 0. || host_ns == 0 {
                return live;
            }
            let a = accel.unwrap_or_default();
            let imu = [g.pitch, g.yaw, g.roll, a.x, a.y, a.z];
            let held = self.guard.sample(&s.stability, imu, host_ns);
            if held[..3] == imu[..3] { return live; }
            let corrected = project(jsm::Gyro { pitch: held[0], yaw: held[1], roll: held[2] });
            let rate = Vec2::from(live);
            s.stability.axis.select(rate, rate.lerp(corrected.into(), s.stability.strength)).into()
        };
        let Some((chain, time)) = filters.filter(|(chain, _)| active && chain.has_active()) else {
            let projected = stabilize(gyro);
            return self.aim.sample_projected_motion_with_gain(
                &s.aim,
                &s.pad,
                &s.curves,
                projected,
                dt,
                gyro,
                &self.actions,
                !active,
                gain,
                |rate, accel_gain_x| opposite.scale(rate, accel_gain_x),
            );
        };

        // The estimator observes the physical IMU. Scripts see its bias-corrected
        // rate in Studio's existing forward/right/down frame, in degrees/s.
        chain.begin_sample();
        let sample = filter_sample(Vec3::new(-gyro.roll, gyro.pitch, gyro.yaw), accel, dt, time);
        if chain.has_stage(Stage::RawGyro) {
            let [roll, pitch, yaw] = chain.process(Stage::RawGyro, sample).map(|v| v as f32);
            gyro = jsm::Gyro {
                pitch,
                yaw,
                roll: -roll,
            };
        }
        let mut projected = stabilize(gyro);
        if chain.has_stage(Stage::BeforeBuiltin) {
            projected =
                s.script_axis.select(projected.into(), filter_screen_rate(chain, Stage::BeforeBuiltin, sample, projected.into())).into();
        }

        // The original script API places after_builtin after the acceleration
        // curve but before base sensitivity and the vertical ratio.
        let after = chain.has_stage(Stage::AfterBuiltin);
        let mut aim = s.aim;
        if after {
            aim.min_sens = (1., 1.);
            aim.max_sens = (s.fast_multiplier, s.fast_multiplier);
        }
        self.aim.sample_projected_motion_with_gain(
            &aim,
            &s.pad,
            &s.curves,
            projected,
            dt,
            gyro,
            &self.actions,
            !active,
            gain,
            |rate, accel_gain_x| {
                let rate = if after {
                    s.script_axis.select(rate, filter_screen_rate(chain, Stage::AfterBuiltin, sample, rate))
                        * Vec2::from(s.aim.min_sens)
                } else {
                    rate
                };
                // Counter-steer adjusts the final horizontal output, after any
                // after_builtin script and base sensitivity, and never pitch.
                // gx is the multiplier the native sample actually applied to x
                // (unit base sensitivity in this after_builtin path).
                opposite.scale(rate, accel_gain_x)
            },
        )
    }

    /// Evaluate one isolated camera rate through the live game's inverse response.
    /// No physical thumb, aim history or user sensitivity is part of this probe.
    pub(super) fn probe_right_travel(&self, fraction: f32) -> Option<f32> {
        let s = &self.settings;
        let pad = jsm::PadSettings {
            gyro_dest: jsm::Dest::RightStick,
            flick_dest: jsm::Dest::Mouse,
            ..s.pad
        };
        let carrier = s
            .right_stick_curve
            .as_ref()
            .map(StickCarrier::CameraRates)
            .or_else(|| StickCarrier::native(&pad));
        jsm::Pad::default()
            .tick_with_response(
                &pad,
                0.,
                &jsm::Analog::default(),
                s.aim.stick_power,
                Vec2::new(fraction * pad.calibration, 0.),
                Vec2::ZERO,
                None,
                [None, carrier.as_ref().map(|curve| curve as &dyn StickResponse)],
            )
            .sticks[1]
            .map(|stick| stick.x)
    }

    /// Practice projects the final virtual report through the game's forward
    /// curve, even when inverse compensation is turned off for an input.
    pub fn camera_rate(&self, stick: Vec2) -> Vec2 {
        let length = stick.length();
        if length == 0. { return Vec2::ZERO; }
        let speed = match &self.settings.right_stick_curve {
            Some(curve) => curve.speed_at(length.min(1.)),
            None => StickCarrier::native(&self.settings.pad)
                .map_or(0., |c| c.speed_at(length.min(1.))),
        };
        Vec2::new(stick.x, -stick.y) * (speed * self.settings.pad.calibration / length)
    }

    pub fn mapped_right(&self, stick: Vec2) -> Vec2 {
        let Some(curve) = self.settings.right_stick_curve.as_ref().filter(|c| c.linearize_stick) else {
            return stick;
        };
        let length = stick.length();
        if length == 0. {
            Vec2::ZERO
        } else {
            stick * (curve.travel_at(length.min(1.)) / length)
        }
    }

    pub fn output(&mut self, dt: f32, gesture: Option<Vec2>, mapped_right: Vec2) -> Vec2 {
        if gesture.is_none() {
            self.clear_stick();
        }
        let gesture = self.pending_flick.take().or(gesture);
        let idle = !self.has_sample && gesture.is_none();
        if idle && self.settings.pad.gyro_dest != jsm::Dest::RightStick {
            self.right = None;
            return Vec2::ZERO;
        }
        self.stick_active = gesture.is_some();
        let s = &self.settings;
        let mut analog = s.analog;
        let mut pad = s.pad;
        if !s.linearize_gyro {
            // Disable the native power/deadzone fallback for live camera rates.
            // Keep s.pad intact so in-game calibration can still probe the curve.
            pad.out[1] = Default::default();
        }
        if gesture.is_none() && pad.gyro_dest == jsm::Dest::Mouse {
            pad.flick_dest = jsm::Dest::Mouse;
            analog.right.mode = jsm::StickMode::Inert;
        }
        analog.left.mode = if gesture.is_some() {
            s.gesture_mode
        } else {
            jsm::StickMode::Inert
        };
        let mut input = jsm::PadInput::default();
        input.sticks[1] = mapped_right.into();
        if analog.left.mode == jsm::StickMode::VirtualStick(1) {
            // In native stick-aim mode the selected thumb owns the carrier.
            input.sticks[1] = gesture.unwrap_or_default().into();
            analog.right.outer_dz = analog.left.outer_dz;
            analog.left.mode = jsm::StickMode::Inert;
            pad.out[1].virtual_scale = s.stick_scale;
        } else {
            input.sticks[0] = gesture.unwrap_or_default().into();
        }
        self.analog.tick(&analog, dt, &input);
        if idle {
            // The native mixer reads the previous report's physical direction.
            // Track it while the gyro is gated so the first live report can add
            // gyro to a stick the player was already holding.
            self.right = None;
            return Vec2::ZERO;
        }
        let aimed = self.aim.tick_sampled(
            &s.aim,
            &pad,
            &s.motion,
            &s.curves,
            self.gravity,
            dt,
            jsm::Gyro::default(),
            &self.analog,
            &self.actions,
            &|_| false,
            jsm::JsmGyroClock::Unchanged,
        );
        let carrier = match s.right_stick_curve.as_ref() {
            Some(curve) if s.linearize_gyro => Some(StickCarrier::CameraRates(curve)),
            Some(curve) if curve.linearize_stick => {
                // Apply stick-aim sensitivity before inverting the game response.
                let scale = std::mem::replace(&mut pad.out[1].virtual_scale, 1.);
                Some(StickCarrier::ThumbOnly(curve, scale))
            }
            _ => StickCarrier::native(&pad),
        };
        self.right = self
            .pad
            .tick_with_response(
                &pad,
                dt,
                &self.analog,
                s.aim.stick_power,
                aimed.gyro_dps,
                aimed.flick_dps,
                None,
                [None, carrier.as_ref().map(|curve| curve as &dyn StickResponse)],
            )
            .sticks[1];
        if pad.gyro_dest == jsm::Dest::RightStick && pad.flick_dest == jsm::Dest::Mouse {
            aimed.stick_mouse
        } else {
            aimed.mouse
        }
    }
}

#[cfg(test)]
mod opposite_gain_scale_tests {
    use super::*;

    fn close(actual: f32, expected: f32) {
        assert!((actual - expected).abs() < 1e-4, "{actual} != {expected}");
    }

    #[test]
    fn active_opposing_factor_excludes_gx_and_allows_a_ratio_below_one() {
        // factor 1.1 < gx 1.5: factor/gx = .7333 is kept, never clamped to 1.
        let out = OppositeGain { stick_x: -0.68, factor: 1.1, suppress_accel: true }.scale(Vec2::new(100., 25.), 1.5);
        close(out.x, 100. * 1.1 / 1.5);
        assert!(out.x < 100., "compensated x can be lower than the accelerated input");
        assert_eq!(out.y, 25., "y is never compensated");
        // factor 1.2, gx 1.5 -> .8 -> 80; y untouched.
        let out = OppositeGain { stick_x: 0.68, factor: 1.2, suppress_accel: true }.scale(Vec2::new(-100., -25.), 1.5);
        close(out.x, -80.);
        assert_eq!(out.y, -25.);
    }

    #[test]
    fn factor_one_same_direction_zero_stick_and_zero_rate_keep_the_accelerated_rate() {
        let rate = Vec2::new(100., 25.);
        // factor exactly 1 (threshold / flat curve): no compensation.
        assert_eq!(OppositeGain { stick_x: -0.68, factor: 1.0, suppress_accel: true }.scale(rate, 1.5), rate);
        // Same direction: stick right with rightward yaw.
        assert_eq!(OppositeGain { stick_x: 0.68, factor: 1.2, suppress_accel: true }.scale(rate, 1.5), rate);
        // Centred stick and zero rate.
        assert_eq!(OppositeGain { stick_x: 0.0, factor: 2.0, suppress_accel: true }.scale(rate, 1.5), rate);
        assert_eq!(OppositeGain { stick_x: -0.68, factor: 2.0, suppress_accel: true }.scale(Vec2::new(0., 25.), 1.5), Vec2::new(0., 25.));
        assert_eq!(OppositeGain { stick_x: -0.68, factor: 2.0, suppress_accel: true }.scale(Vec2::ZERO, 1.5), Vec2::ZERO);
    }

    #[test]
    fn non_finite_or_tiny_gx_divides_by_one() {
        let g = OppositeGain { stick_x: -0.68, factor: 1.2, suppress_accel: true };
        let rate = Vec2::new(100., 25.);
        for gx in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, 0.0, 1e-7, -1e-7] {
            let out = g.scale(rate, gx);
            close(out.x, 120.);
            assert_eq!(out.y, 25., "gx {gx}");
        }
    }

    #[test]
    fn suppress_accel_false_stacks_factor_on_the_accelerated_rate_only_when_active() {
        let g = |stick_x: f32, factor: f32, suppress_accel: bool| OppositeGain { stick_x, factor, suppress_accel };
        let rate = Vec2::new(2.25, 25.);
        // Active opposing boost: default divides by gx 1.5 -> 2.25 * 1.2/1.5 = 1.8;
        // switch off keeps the accelerated rate and only multiplies by 1.2 -> 2.7.
        close(g(-0.68, 1.2, true).scale(rate, 1.5).x, 1.8);
        close(g(-0.68, 1.2, false).scale(rate, 1.5).x, 2.7);
        assert_eq!(g(-0.68, 1.2, true).scale(rate, 1.5).y, 25.);
        assert_eq!(g(-0.68, 1.2, false).scale(rate, 25.).y, 25., "pitch is never touched");
        // Inactive cases are identical for both switch values: factor == 1,
        // same direction, centred stick, zero rate. The accelerated rate stays.
        for (stick_x, factor) in [(-0.68, 1.0), (0.68, 1.2), (0.0, 2.0), (-0.68, 2.0)] {
            let input = if stick_x == -0.68 && factor == 2.0 { Vec2::new(0., 25.) } else { rate };
            assert_eq!(g(stick_x, factor, true).scale(input, 1.5), input, "{stick_x} {factor}");
            assert_eq!(g(stick_x, factor, false).scale(input, 1.5), input, "{stick_x} {factor}");
        }
        // gx is ignored entirely when the switch is off, even if non-finite/tiny.
        for gx in [f32::NAN, f32::INFINITY, 0.0, 1e-7] {
            close(g(-0.68, 1.2, false).scale(rate, gx).x, 2.7);
        }
        // The other opposing side is symmetric.
        close(g(0.68, 1.2, false).scale(Vec2::new(-2.25, 0.), 1.5).x, -2.7);
    }
}
