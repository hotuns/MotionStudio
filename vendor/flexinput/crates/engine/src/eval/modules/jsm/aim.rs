//! Aiming: the gyro as a mouse, a stick as a mouse, and flick stick.
//!
//! JSM's own pipeline (`src/main.cpp` around the IMU callback, and
//! `JoyShock::handleFlickStick`), in order: put the gyro in the space the config
//! asked for, smooth it, apply the cutoff, let the gyro buttons block it, run the
//! trackball, apply the sensitivity ramp, then add whatever the sticks are
//! contributing and turn the lot into one mouse displacement for this tick.
//!
//! ## Which way round the axes go
//!
//! JSM names its gyro axes in its own frame and ours are not the same, so the two
//! that matter are pinned to what JSM's *defaults* have to do — its default
//! config aims right when you turn right, and up when you tilt up:
//!
//! * `MOUSE_X_FROM_GYRO_AXIS = Y` does `gyroX -= inGyroY`, so turning right must
//!   make JSM's Y negative. Our `gyro_z` is positive turning right, so
//!   **JSM Y = -gyro_z**.
//! * `MOUSE_Y_FROM_GYRO_AXIS = X` does `gyroY -= inGyroX` against a screen whose
//!   y counts downward, so tilting up must make JSM's X positive. Our `gyro_y` is
//!   positive tilting up, so **JSM X = +gyro_y**.
//! * Nothing in JSM's defaults uses its Z (roll), so its sign can't be pinned the
//!   same way: **JSM Z = +gyro_x**, and a config that puts Z in a mouse axis mask
//!   may want `GYRO_AXIS_X` / `GYRO_AXIS_Y` inverted. It is the one axis here
//!   that wants checking on a real pad.
//!
//! Our bus counts mouse y upward (the sink negates it), JSM's counts downward, so
//! the vertical half is negated on the way out.

use std::collections::HashSet;

use glam::Vec2;

use super::analog::{Analog, StickMode};
use super::names::{Btn, GyroAction};
use super::pad::{self, Dest};

/// JSM's own buffer sizes for the two smoothers and the trackball.
const GYRO_SAMPLES: usize = 256;
const FLICK_SAMPLES: usize = 256;
const TRACKBALL_SAMPLES: usize = 100;

/// Which gyro axes feed one mouse axis (`MOUSE_X_FROM_GYRO_AXIS`). JSM takes a
/// set, so `X+Y` is a legal value.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct AxisMask {
    pub x: bool,
    pub y: bool,
    pub z: bool,
}

impl AxisMask {
    pub const X: AxisMask = AxisMask { x: true, y: false, z: false };
    pub const Y: AxisMask = AxisMask { x: false, y: true, z: false };
    pub fn none(self) -> bool { !self.x && !self.y && !self.z }
}

/// `FLICK_SNAP_MODE`.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum SnapMode {
    #[default]
    None,
    /// Quarter turns.
    Four,
    /// Eighth turns.
    Eight,
}

/// Native initial flick snapping, shared with the headless RWS adapter.
pub(crate) fn snap_flick_angle(angle: f32, mode: SnapMode, strength: f32) -> f32 {
    use std::f32::consts::PI;
    if mode == SnapMode::None { return angle; }
    let interval = match mode {
        SnapMode::Four => PI / 2.0,
        SnapMode::Eight => PI / 4.0,
        SnapMode::None => PI,
    };
    let snapped = (angle / interval).round() * interval;
    angle * (1.0 - strength) + snapped * strength
}

/// FLICK_ONLY keeps the initial turn but excludes outer-ring rotation.
pub(crate) fn flick_rotates(mode: StickMode) -> bool {
    mode != StickMode::FlickOnly
}

/// What turns the gyro off (or on): `GYRO_OFF` / `GYRO_ON`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct GyroButton {
    pub source: GyroSource,
    /// `GYRO_ON = …`: off until the button is held, rather than the other way up.
    pub always_off: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GyroSource {
    Button(Btn),
    LeftStick,
    RightStick,
    /// `GYRO_ON = NONE` — never on.
    Never,
}

/// How much of a rotation at `length` deg/s survives the cutoff, 0..1.
///
/// This is the gyro's deadzone: below `GYRO_CUTOFF_SPEED` a slow drift is thrown
/// away entirely, and a `GYRO_CUTOFF_RECOVERY` above it fades the rotation back
/// in across that band instead of switching it on. It scales the VELOCITY, before
/// the sensitivity ramp reads it — so a config with a cutoff aims at nothing
/// below that speed however high its sensitivity is.
///
/// Shared with the editor's curve preview, which would otherwise draw a config's
/// deadzone as if it weren't there.
pub fn cutoff_factor(s: &Settings, length: f32) -> f32 {
    if s.cutoff_recovery > s.cutoff_speed {
        ((length - s.cutoff_speed) / (s.cutoff_recovery - s.cutoff_speed)).clamp(0.0, 1.0)
    } else if s.cutoff_speed > 0.0 && length < s.cutoff_speed {
        0.0
    } else {
        1.0
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Settings {
    pub min_sens: (f32, f32),
    pub max_sens: (f32, f32),
    pub min_threshold: f32,
    pub max_threshold: f32,
    /// `GYRO_AXIS_X` / `GYRO_AXIS_Y`: 1.0 or -1.0.
    pub axis_x: f32,
    pub axis_y: f32,
    /// `STICK_AXIS_X` / `STICK_AXIS_Y`: the same inversion for the mouse a stick
    /// in `AIM` drives. Separate from the gyro's, as in JSM — plenty of people
    /// want one inverted and not the other.
    pub stick_axis_x: f32,
    pub stick_axis_y: f32,
    pub mouse_x_from: AxisMask,
    pub mouse_y_from: AxisMask,
    pub cutoff_speed: f32,
    pub cutoff_recovery: f32,
    pub smooth_threshold: f32,
    pub smooth_time: f32,
    pub trackball_decay: f32,
    pub real_world_calibration: f32,
    pub in_game_sens: f32,
    pub gyro_button: Option<GyroButton>,
    pub stick_sens: (f32, f32),
    pub stick_power: f32,
    pub stick_accel_rate: f32,
    pub stick_accel_cap: f32,
    pub flick_time: f32,
    pub flick_time_exponent: f32,
    pub flick_snap: SnapMode,
    pub flick_snap_strength: f32,
    pub flick_snap_range_deg: f32,
    pub flick_deadzone_angle: f32,
    pub rotate_smooth_override: f32,
    /// `MOUSE_RING_RADIUS`, which `MOUSE_AREA` scales its movement by.
    pub mouse_ring_radius: f32,
}

impl Settings {
    /// Shared by the first outer-ring edge and the read-only settings preview.
    pub fn initial_flick_angle(&self, raw: f32) -> f32 {
        use std::f32::consts::PI;
        let half_sector = if self.flick_snap == SnapMode::Eight { 22.5 } else { 45.0 };
        let angle = if self.flick_snap_range_deg < half_sector
            && (snap_flick_angle(raw, self.flick_snap, 1.0) - raw).abs()
                > self.flick_snap_range_deg.to_radians() + 2.0 * f32::EPSILON {
            raw
        } else {
            snap_flick_angle(raw, self.flick_snap, self.flick_snap_strength)
        };
        if angle.abs() * (180.0 / PI) < self.flick_deadzone_angle { 0.0 } else { angle }
    }

    pub fn stick_flick_time(delta: f32, speed: f32) -> f32 {
        if speed > 0.0 { delta.abs() / (speed * std::f32::consts::PI / 180.0) } else { 0.0 }
    }
}

impl Default for Settings {
    fn default() -> Self {
        // JSM's defaults, from its own command registry.
        Settings {
            min_sens: (0.0, 0.0),
            max_sens: (0.0, 0.0),
            min_threshold: 0.0,
            max_threshold: 0.0,
            axis_x: 1.0,
            axis_y: 1.0,
            stick_axis_x: 1.0,
            stick_axis_y: 1.0,
            mouse_x_from: AxisMask::Y,
            mouse_y_from: AxisMask::X,
            cutoff_speed: 0.0,
            cutoff_recovery: 0.0,
            smooth_threshold: 0.0,
            smooth_time: 0.125,
            trackball_decay: 1.0,
            real_world_calibration: 40.0,
            in_game_sens: 1.0,
            gyro_button: None,
            stick_sens: (360.0, 360.0),
            stick_power: 1.0,
            stick_accel_rate: 0.0,
            stick_accel_cap: 1_000_000.0,
            flick_time: 0.1,
            flick_time_exponent: 0.0,
            flick_snap: SnapMode::None,
            flick_snap_strength: 1.0,
            flick_snap_range_deg: 45.0,
            flick_deadzone_angle: 0.0,
            rotate_smooth_override: -1.0,
            mouse_ring_radius: 128.0,
        }
    }
}

/// What one tick of aiming produced.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Aimed {
    /// The mouse displacement for this tick, in the bus's pixels.
    pub mouse: Vec2,
    /// Native stick displacement before the legacy GYRO_OUTPUT mouse gate.
    pub stick_mouse: Vec2,
    /// The gyro's camera rate in deg/s, for a virtual stick to carry. Zero unless
    /// `GYRO_OUTPUT` names a stick — the mouse gets it in `mouse` instead.
    pub gyro_dps: Vec2,
    /// The flick stick's camera rate in deg/s, on the same terms.
    pub flick_dps: Vec2,
    /// With `GYRO_OUTPUT = *_ROTATION`: how fast to turn that stick, in deg/s
    /// clockwise — the gyro's horizontal camera rate, through everything above
    /// (space, smoothing, cutoff, the gyro button, the sensitivity ramp). Zero
    /// otherwise.
    pub turn_dps: f32,
    /// With `GYRO_OUTPUT = MIDI`: the rotation rate in deg/s as (turn, tilt,
    /// roll), up and right positive — through the gyro space, smoothing, cutoff,
    /// the gyro button and the inversions, but NOT the sensitivity ramp, which
    /// is a game's business. `GYRO_MIDI_SCALE` is what full scale means here.
    pub midi_dps: glam::Vec3,
    /// The speed the sensitivity curve is read at, in deg/s, for the Tune
    /// panel's graph to mark: the rotation as this node has it — whatever
    /// reshaped the gyro upstream included — after the gyro space and the
    /// smoothing, before the cutoff, which the drawn curve applies itself. Zero
    /// while the gyro is off.
    pub curve_dps: f32,
}

/// The pad's rotation this tick, in degrees per second, on our bus's axes.
#[derive(Clone, Copy, Default, Debug)]
pub struct Gyro {
    pub roll: f32,
    pub pitch: f32,
    pub yaw: f32,
}

/// One stick's flick state.
struct Flick {
    flicking: bool,
    /// The angle this flick is turning through, in radians.
    delta: f32,
    /// How far through the flick's easing we are, 0..1.
    done: f32,
    /// A flick is still being paid out. JSM asks `flick_percent_done < 1`, which
    /// is also true for a stick that has never flicked at all (it starts at
    /// zero) — so the fact of a flick being underway is tracked outright.
    paying_out: bool,
    since: f64,
    samples: Box<[f32; FLICK_SAMPLES]>,
    front: usize,
}

impl Default for Flick {
    fn default() -> Self {
        Flick {
            flicking: false,
            delta: 0.0,
            done: 0.0,
            paying_out: false,
            since: 0.0,
            samples: Box::new([0.0; FLICK_SAMPLES]),
            front: 0,
        }
    }
}

#[derive(Default)]
struct StickAim {
    /// `STICK_ACCELERATION_RATE`'s running multiplier.
    acceleration: f32,
    flick: Flick,
}

/// One turn a binding started (`FLICK_R90`), still paying out.
struct BoundFlick {
    /// The whole turn in degrees, right positive.
    deg: f32,
    /// Its own time in seconds, if the binding gave one.
    secs: Option<f32>,
    since: f64,
    /// How far through its easing it is, 0..1, on the way to a mouse.
    done: f32,
    /// Degrees it has turned so far, on the way to a stick.
    turned: f32,
}

/// A timestamped host can advance binding timers without feeding another gyro sample.
#[derive(Clone, Copy, Default)]
pub enum JsmGyroClock {
    #[default]
    Tick,
    Sample(f32),
    Unchanged,
    Reset,
}

impl JsmGyroClock {
    pub(crate) fn interval(self, dt: f32) -> Option<f32> {
        match self {
            Self::Tick => Some(dt),
            Self::Sample(seconds) => Some(seconds),
            Self::Unchanged | Self::Reset => None,
        }
    }
}

struct GyroAim {
    velocity: Vec2,
    midi_dps: glam::Vec3,
    curve_dps: f32,
    /// Actual acceleration multiplier applied to the x camera rate on this
    /// sample (relative to the base `min_sens.0`; the bezier callback's raw
    /// multiplier in the gain branch). 1.0 means no acceleration on x. Exposed
    /// to the post-filter transform so Studio can exclude an active boosted
    /// half-axis from acceleration; other consumers ignore it.
    accel_gain_x: f32,
}
impl Default for GyroAim {
    fn default() -> Self {
        Self {
            velocity: Vec2::ZERO,
            midi_dps: glam::Vec3::ZERO,
            curve_dps: 0.0,
            accel_gain_x: 1.0,
        }
    }
}

/// The aiming state of one JSM Config node.
pub struct Aim {
    /// Seconds since the config was compiled. `f64`: an `f32` this far from
    /// zero stops taking a tick's step after an hour or so (see `bind.rs`).
    t: f64,
    gyro_samples: Box<[(f32, f32); GYRO_SAMPLES]>,
    gyro_front: usize,
    trackball_x: Box<[f32; TRACKBALL_SAMPLES]>,
    trackball_y: Box<[f32; TRACKBALL_SAMPLES]>,
    trackball_ix: usize,
    trackball_iy: usize,
    last_abs_x: f32,
    last_abs_y: f32,
    sticks: [StickAim; 2],
    bound_flicks: Vec<BoundFlick>,
    /// The custom-curve fork's own running state.
    decay: super::cc::Decay,
    one_euro_x: super::cc::OneEuro,
    one_euro_y: super::cc::OneEuro,
    brake: super::cc::Brake,
    sampled_gyro: GyroAim,
}

impl Default for Aim {
    fn default() -> Self {
        Aim {
            t: 0.0,
            gyro_samples: Box::new([(0.0, 0.0); GYRO_SAMPLES]),
            gyro_front: 0,
            trackball_x: Box::new([0.0; TRACKBALL_SAMPLES]),
            trackball_y: Box::new([0.0; TRACKBALL_SAMPLES]),
            trackball_ix: 0,
            trackball_iy: 0,
            last_abs_x: 0.0,
            last_abs_y: 0.0,
            sticks: [StickAim::default(), StickAim::default()],
            bound_flicks: Vec::new(),
            decay: super::cc::Decay::default(),
            one_euro_x: super::cc::OneEuro::default(),
            one_euro_y: super::cc::OneEuro::default(),
            brake: super::cc::Brake::default(),
            sampled_gyro: GyroAim::default(),
        }
    }
}

impl Aim {
    /// Whether the stick is still in the outer ring of its native Flick gesture.
    pub fn flick_engaged(&self, side: usize) -> bool {
        self.sticks.get(side).is_some_and(|stick| stick.flick.flicking)
    }

    /// Is this stick's flick still being paid out? A modeshift can't take the
    /// stick out of flick mode mid-turn: JSM degrades it to `FLICK_ONLY` so the
    /// turn finishes instead of stopping halfway round.
    pub fn flick_unfinished(&self, side: usize) -> bool {
        self.sticks[side].flick.paying_out
    }

    /// Start a turn a binding fired. Several run side by side and add up.
    pub fn start_flick(&mut self, deg: f32, secs: Option<f32>) {
        self.bound_flicks.push(BoundFlick { deg, secs, since: self.t, done: 0.0, turned: 0.0 });
    }

    /// One tick of the turns bindings started, on the terms `flick` works in: mouse
    /// pixels eased over the time (`FLICK_TIME`, unless the binding names its own),
    /// or for a virtual stick a camera rate in deg/s, right positive. A stick turns
    /// at `VIRTUAL_STICK_CALIBRATION` — slower if the binding's own time asks for
    /// that, never faster, since a stick can only be pushed so far.
    fn tick_bound_flicks(&mut self, s: &Settings, p: &pad::Settings, dt: f32) -> (f32, f32) {
        let now = self.t;
        let to_stick = p.flick_dest.side().is_some();
        let cal = s.real_world_calibration / s.in_game_sens.max(1e-6);
        let (mut px, mut dps) = (0.0, 0.0);
        self.bound_flicks.retain_mut(|f| {
            let elapsed = (now - f.since) as f32;
            if to_stick {
                let full = p.calibration.max(0.0);
                let rate = match f.secs {
                    Some(t) if t > 0.0 => (f.deg.abs() / t).min(full),
                    _ => full,
                };
                let left = (f.deg.abs() - f.turned).max(0.0);
                let step = (rate * dt).min(left);
                f.turned += step;
                if dt > 0.0 {
                    dps += f.deg.signum() * step / dt;
                }
                return rate > 0.0 && left - step > 1e-4;
            }
            let mut percent = match f.secs {
                Some(t) => elapsed / t.max(1e-6),
                None => {
                    elapsed / s.flick_time.max(1e-6)
                        / crate::eval::flick_time_scale(f.deg.to_radians(), s.flick_time_exponent)
                }
            };
            percent = percent.min(1.0);
            px += (crate::eval::ease_out_quad(percent) - crate::eval::ease_out_quad(f.done)) * f.deg * cal;
            f.done = percent;
            percent < 1.0
        });
        (px, dps)
    }

    /// One tick of aiming. Returns the mouse displacement for this tick in our
    /// bus's terms: pixels, y counting upward.
    pub fn tick(
        &mut self,
        s: &Settings,
        p: &pad::Settings,
        m: &super::motion::Settings,
        c: &super::cc::Settings,
        gravity: super::motion::Gravity,
        dt: f32,
        gyro: Gyro,
        analog: &Analog,
        actions: &HashSet<GyroAction>,
        down: &dyn Fn(Btn) -> bool,
    ) -> Aimed {
        self.tick_sampled(s, p, m, c, gravity, dt, gyro, analog, actions, down, JsmGyroClock::Tick)
    }

    pub fn tick_sampled(
        &mut self,
        s: &Settings,
        p: &pad::Settings,
        m: &super::motion::Settings,
        c: &super::cc::Settings,
        gravity: super::motion::Gravity,
        dt: f32,
        gyro: Gyro,
        analog: &Analog,
        actions: &HashSet<GyroAction>,
        down: &dyn Fn(Btn) -> bool,
        clock: JsmGyroClock,
    ) -> Aimed {
        self.t += dt as f64;
        // ── is the gyro on at all? ───────────────────────────────────────────
        let mut blocked = match s.gyro_button {
            None => false,
            Some(b) => {
                let held = match b.source {
                    GyroSource::Button(btn) => down(btn),
                    GyroSource::LeftStick => analog.stick_active(0),
                    GyroSource::RightStick => analog.stick_active(1),
                    GyroSource::Never => false,
                };
                b.always_off ^ held
            }
        };
        // A binding's gyro action overrides the setting for as long as it lasts.
        if actions.contains(&GyroAction::On) { blocked = false; }
        if actions.contains(&GyroAction::Off) { blocked = true; }

        if matches!(clock, JsmGyroClock::Reset) {
            self.reset_sampled_gyro();
        }
        let sample_dt = clock.interval(dt);
        if let Some(seconds) = sample_dt {
            let projected = Self::project_motion(s, m, c, gravity, gyro);
            self.sampled_gyro = self.gyro_sample(s, p, c, projected, seconds, gyro, actions, blocked, None);
        } else if blocked { self.block_sampled_gyro(); }
        let Vec2 { x: vel_x, y: vel_y } = self.sampled_gyro.velocity;

        // ── the sticks ───────────────────────────────────────────────────────
        let mut cam = Vec2::ZERO;
        let mut flick_dps = Vec2::ZERO;
        for side in 0..2 {
            let (mouse, dps) = self.stick(s, p, dt, side, analog);
            cam += mouse;
            flick_dps.x += dps;
        }
        let (bound_px, bound_dps) = self.tick_bound_flicks(s, p, dt);
        flick_dps.x += bound_dps;

        // ── where the gyro's rate goes ───────────────────────────────────────
        // A stick carries it in camera terms (deg/s, y down, which is what
        // `pad::virtual_stick` adds it to); the mouse takes it in pixels below.
        let gyro_dps = match p.gyro_dest.side() {
            Some(_) => Vec2::new(vel_x, vel_y),
            None => Vec2::ZERO,
        };
        // A stick turned by the gyro takes the horizontal turn only: a camera
        // turning right is the stick turning clockwise, and pitch has no part in
        // a direction on a flat circle.
        let turn_dps = if p.gyro_dest.rotation_side().is_some() && sample_dt.is_some() { vel_x } else { 0.0 };

        // ── one displacement, in our bus's terms ─────────────────────────────
        //
        // JSM gates the whole mouse move on `GYRO_OUTPUT` being `MOUSE`, so
        // pointing the gyro at a virtual stick also stops an `AIM` stick from
        // moving the mouse. That reads like an oversight rather than a design, but
        // it is what a config written against JSM was tuned on, so it is
        // reproduced — and the editor says as much on the `GYRO_OUTPUT` line so
        // nobody has to discover it the hard way.
        //
        // A bound flick isn't JSM's, so that gate doesn't reach it: it goes where
        // `FLICK_STICK_OUTPUT` says and nothing else silences it.
        let mouse = if p.gyro_dest == Dest::Mouse {
            self.gyro_mouse_delta(s, sample_dt.unwrap_or(0.0)) + cam
        } else {
            Vec2::ZERO
        } + Vec2::new(bound_px, 0.0);
        let GyroAim { midi_dps, curve_dps, .. } = self.sampled_gyro;
        Aimed { mouse, stick_mouse: cam, gyro_dps, flick_dps, turn_dps, midi_dps, curve_dps }
    }

    /// Advance only the gyro half for a timestamped sensor sample. Stick travel
    /// and flick payout keep their own tick, reading the retained camera rate.
    pub fn sample_motion(
        &mut self, s: &Settings, p: &pad::Settings, m: &super::motion::Settings,
        c: &super::cc::Settings, gravity: super::motion::Gravity, dt: f32,
        gyro: Gyro, actions: &HashSet<GyroAction>, blocked: bool,
    ) -> Vec2 {
        let projected = Self::project_motion(s, m, c, gravity, gyro);
        self.sample_projected_motion(s, p, c, projected, dt, gyro, actions, blocked, std::convert::identity)
    }

    /// Process a projected gyro sample through the same native response. The
    /// transform sees only the gyro camera rate, before mouse or stick output.
    pub fn sample_projected_motion(
        &mut self, s: &Settings, p: &pad::Settings, c: &super::cc::Settings,
        projected: (f32, f32), dt: f32, gyro: Gyro, actions: &HashSet<GyroAction>,
        blocked: bool, transform: impl FnOnce(Vec2) -> Vec2,
    ) -> Vec2 {
        self.sample_projected_motion_with_gain(s, p, c, projected, dt, gyro, actions, blocked, None, |value, _accel_gain_x| transform(value))
    }

    /// Optional user gain at the native sensitivity stage, before braking and base axis scaling.
    /// The transform receives the retained camera velocity plus the actual x
    /// acceleration multiplier applied to this sample (`accel_gain_x`), so a
    /// caller can compensate a specific output half without changing the
    /// native speed history or the y axis.
    pub fn sample_projected_motion_with_gain(
        &mut self, s: &Settings, p: &pad::Settings, c: &super::cc::Settings,
        projected: (f32, f32), dt: f32, gyro: Gyro, actions: &HashSet<GyroAction>,
        blocked: bool, gain: Option<&dyn Fn(f32) -> f32>, transform: impl FnOnce(Vec2, f32) -> Vec2,
    ) -> Vec2 {
        self.sampled_gyro = self.gyro_sample(s, p, c, projected, dt, gyro, actions, blocked, gain);
        if !blocked {
            let accel_gain_x = self.sampled_gyro.accel_gain_x;
            self.sampled_gyro.velocity = transform(self.sampled_gyro.velocity, accel_gain_x);
        }
        if p.gyro_dest == Dest::Mouse { self.gyro_mouse_delta(s, dt) } else { Vec2::ZERO }
    }

    fn gyro_mouse_delta(&self, s: &Settings, seconds: f32) -> Vec2 {
        let calibration = s.real_world_calibration / s.in_game_sens.max(1e-6);
        let v = self.sampled_gyro.velocity;
        Vec2::new(v.x * calibration * seconds, -(v.y * calibration * seconds))
    }

    /// Mute the retained camera rate immediately on a button edge. The rolling
    /// history and gravity keep advancing on physical samples while blocked.
    pub fn block_sampled_gyro(&mut self) {
        self.one_euro_x.reset();
        self.one_euro_y.reset();
        self.brake.reset();
        self.sampled_gyro = GyroAim::default();
    }

    pub fn reset_sampled_gyro(&mut self) {
        self.gyro_samples.fill((0.0, 0.0));
        self.gyro_front = 0;
        self.trackball_x.fill(0.0);
        self.trackball_y.fill(0.0);
        self.trackball_ix = 0;
        self.trackball_iy = 0;
        self.last_abs_x = 0.0;
        self.last_abs_y = 0.0;
        self.decay.reset();
        self.block_sampled_gyro();
    }

    pub fn reset_sticks(&mut self) {
        self.sticks = Default::default();
    }

    /// Unfiltered screen-axis rotation in degrees/s, also used by game-angle calibration.
    pub fn project_motion(
        s: &Settings, m: &super::motion::Settings, c: &super::cc::Settings,
        gravity: super::motion::Gravity, gyro: Gyro,
    ) -> (f32, f32) {
        // JSM's frame, from the note at the top of this file.
        let (in_x, in_y, in_z) = (gyro.pitch, -gyro.yaw, gyro.roll);

        // ── the gyro, into the two mouse axes ────────────────────────────────
        // `LOCAL` measures about the neutral hold `LOCAL_AXIS_OFFSET` names, before
        // the axis picks, so they choose among the neutral's yaw and roll.
        let local = super::motion::neutral_pitch(
            super::motion::JsmGyro { x: in_x, y: in_y, z: in_z },
            m.local_axis_offset,
        );
        let pick = |m: AxisMask, x_sign: f32| {
            let (in_x, in_y, in_z) = (local.x, local.y, local.z);
            // `gyroX += inGyroX; gyroX -= inGyroY; gyroX -= inGyroZ` for mouse x,
            // and the signs the other way round for mouse y.
            let mut v = 0.0;
            if m.x { v += x_sign * in_x; }
            if m.y { v += -x_sign * in_y; }
            if m.z { v += -x_sign * in_z; }
            v
        };
        if m.space == super::motion::Space::YawPlusRoll {
            // The custom-curve fork's space: pitch on the vertical, yaw with a share
            // of roll mixed into the turn. See `cc.rs`.
            super::cc::yaw_plus_roll(c, glam::Vec3::new(in_x, in_y, in_z))
        } else if m.space.needs_gravity() {
            // A space measured against gravity ignores the axis masks entirely —
            // it works out which way "turning" and "leaning" point from where down
            // is, and takes the gyro's component along that. See `motion.rs`.
            super::motion::gravity_space(
                m.space,
                gravity,
                super::motion::JsmGyro { x: in_x, y: in_y, z: in_z },
            )
        } else {
            super::motion::local_space(
                pick(s.mouse_x_from, 1.0),
                pick(s.mouse_y_from, -1.0),
                local.z,
                c.roll_contribution,
            )
        }
    }

    fn gyro_sample(
        &mut self,
        s: &Settings,
        p: &pad::Settings,
        c: &super::cc::Settings,
        projected: (f32, f32),
        dt: f32,
        gyro: Gyro,
        actions: &HashSet<GyroAction>,
        blocked: bool,
        gain: Option<&dyn Fn(f32) -> f32>,
    ) -> GyroAim {
        let (mut gx, mut gy) = projected;

        // ── smoothing ────────────────────────────────────────────────────────
        if !c.smooth_axis[0] { gx = 0.; }
        if !c.smooth_axis[1] { gy = 0.; }
        if c.decay_smoothing {
            // The fork's alternative: one exponential smoother whose time constant
            // shrinks as the pad speeds up, instead of a rolling average.
            let (sx, sy) = self.decay.smooth(gx, gy, dt, s.smooth_time, s.smooth_threshold);
            gx = sx;
            gy = sy;
        } else {
            self.decay.reset();
            let length = (gx * gx + gy * gy).sqrt();
            let samples = ((s.smooth_time / dt.max(1e-6)) as usize).clamp(1, GYRO_SAMPLES);
            let (sx, sy) = self.smooth_gyro(gx, gy, length, s.smooth_threshold / 2.0, s.smooth_threshold, samples);
            gx = sx;
            gy = sy;
        }

        // ── the one-euro filter, when the command has switched it on ──────────
        if !c.smooth_axis[0] { gx = projected.0; }
        if !c.smooth_axis[1] { gy = projected.1; }
        let before_euro = (gx, gy);
        if c.one_euro_enabled {
            gx = self.one_euro_x.filter(gx, dt, c.one_euro_min_cutoff, c.one_euro_speed_coeff);
            gy = self.one_euro_y.filter(gy, dt, c.one_euro_min_cutoff, c.one_euro_speed_coeff);
        } else {
            self.one_euro_x.reset();
            self.one_euro_y.reset();
        }

        // The speed the deceleration brake measures against: post-smoothing, before
        // the cutoff and before anything synthetic is added. The fork records it
        // exactly here, and the order matters — a cutoff fading the tail of a flick
        // out would read as braking all by itself.
        if !c.euro_axis[0] { gx = before_euro.0; }
        if !c.euro_axis[1] { gy = before_euro.1; }
        let axis_speed = |x: f32, y: f32, axes: [bool; 2]| match axes {
            [true, false] => x.abs(),
            [false, true] => y.abs(),
            _ => (x * x + y * y).sqrt(),
        };
        let brake_speed = axis_speed(gx, gy, c.brake_axis);

        // ── cutoff: ignore a slow drift, fade back in over the recovery band ──
        let length = axis_speed(gx, gy, c.idle_axis);
        let factor = cutoff_factor(s, length);
        if factor != 1.0 {
            if c.idle_axis[0] { gx *= factor; }
            if c.idle_axis[1] { gy *= factor; }
        }

        // ── trackball: let the last of the movement carry on, decaying ───────
        let track_x = actions.contains(&GyroAction::Trackball) || actions.contains(&GyroAction::TrackballX);
        let track_y = actions.contains(&GyroAction::Trackball) || actions.contains(&GyroAction::TrackballY);
        let (tx, ty) = self.trackball(s, dt, gx, gy, track_x, track_y);
        gx = tx;
        gy = ty;

        if blocked {
            gx = 0.0;
            gy = 0.0;
            // The fork resets the one-euro filter here, and rightly: coming back from
            // a blocked gyro should not have to wash the filter's memory of zero out
            // first. The brake goes with it — a blocked gyro reads as a dead stop,
            // which is exactly the shape the brake watches for, so leaving it engaged
            // would damp the first movement after the gyro comes back.
            self.one_euro_x.reset();
            self.one_euro_y.reset();
            self.brake.reset();
        }

        // ── axis signs, and the inversions a binding can ask for ─────────────
        let invert = actions.contains(&GyroAction::Invert);
        let sign_x = if invert || actions.contains(&GyroAction::InvertX) { -s.axis_x } else { s.axis_x };
        let sign_y = if invert || actions.contains(&GyroAction::InvertY) { -s.axis_y } else { s.axis_y };
        let mut vel_x = gx * sign_x;
        let mut vel_y = gy * sign_y;
        // JSM counts pitch downward (the screen's y); a MIDI value rises as the
        // pad tilts up. Roll isn't in JSM's two-axis pipeline at all, so it is
        // the pad's own, held at zero with the rest while the gyro is off.
        let midi_dps = if p.gyro_dest == Dest::Midi {
            glam::Vec3::new(vel_x, -vel_y, if blocked { 0.0 } else { gyro.roll })
        } else {
            glam::Vec3::ZERO
        };

        // ── the brake, then the snap, then the ramp ──────────────────────────
        //
        // This order is the fork's and is not the obvious one: the brake measures
        // BEFORE the snap, so a snap-induced slowdown is not mistaken for the hands
        // stopping, and the speed is recomputed afterwards for the curve. Implement
        // it the other way round and the two features fight each other.
        let speed_for_brake = axis_speed(vel_x, vel_y, c.brake_axis);
        let brake = self.brake.tick(c, dt, brake_speed, speed_for_brake);

        let (sx, sy) = super::cc::angle_snap(c, vel_x, vel_y);
        if c.snap_axis[0] { vel_x = sx; }
        if c.snap_axis[1] { vel_y = sy; }

        // ── the sensitivity ramp ─────────────────────────────────────────────
        let speed = (vel_x * vel_x + vel_y * vel_y).sqrt();
        let magnitude = speed - s.min_threshold;
        let magnitude = magnitude.max(0.0);
        let denom = s.max_threshold - s.min_threshold;
        let ramp = if denom <= 0.0 {
            // The thresholds meet: jump to the high sensitivity as soon as there
            // is any movement at all.
            if magnitude > 0.0 { 1.0 } else { 0.0 }
        } else {
            (magnitude / denom).min(1.0)
        };
        // `LINEAR` is the straight line stock JSM draws; the fork's five curves take
        // their shape from their own parameters instead. Note that three of the six
        // never look at `MAX_GYRO_THRESHOLD` at all.
        let accel_gain_x = if let Some(gain) = gain {
            let multiplier = gain(speed);
            vel_x *= s.min_sens.0 * multiplier;
            vel_y *= s.min_sens.1 * multiplier;
            // The custom bezier callback is already a relative multiplier; its
            // two axes always share it.
            if multiplier.is_finite() { multiplier } else { 1.0 }
        } else {
            let gain_x = super::cc::sensitivity(c, magnitude, ramp, s.max_threshold, s.min_sens.0, s.max_sens.0);
            vel_x *= gain_x;
            vel_y *= super::cc::sensitivity(c, magnitude, ramp, s.max_threshold, s.min_sens.1, s.max_sens.1);
            // `sensitivity` returns the total multiplier (base min_sens plus
            // acceleration). Report only the acceleration factor relative to
            // the x base sensitivity; a zero/non-finite base has no meaningful
            // ratio and reports no acceleration.
            if s.min_sens.0 != 0.0 && s.min_sens.0.is_finite() && gain_x.is_finite() {
                gain_x / s.min_sens.0
            } else {
                1.0
            }
        };
        if brake < 1.0 {
            if c.brake_axis[0] { vel_x *= brake; }
            if c.brake_axis[1] { vel_y *= brake; }
        }
        GyroAim {
            velocity: Vec2::new(vel_x, vel_y),
            midi_dps,
            curve_dps: if blocked { 0.0 } else { brake_speed },
            accel_gain_x,
        }
    }

    /// JSM's gyro smoother: what is over the threshold goes straight through,
    /// what is under it is averaged over the window.
    fn smooth_gyro(&mut self, x: f32, y: f32, length: f32, bottom: f32, top: f32, samples: usize) -> (f32, f32) {
        let immediate = if top <= bottom {
            if length < bottom { 0.0 } else { 1.0 }
        } else {
            ((length - bottom) / (top - bottom)).clamp(0.0, 1.0)
        };
        let smooth = 1.0 - immediate;
        self.gyro_front = (self.gyro_front + GYRO_SAMPLES - 1) % GYRO_SAMPLES;
        self.gyro_samples[self.gyro_front] = (x * smooth, y * smooth);
        let mut out = (0.0, 0.0);
        for i in 0..samples {
            let s = self.gyro_samples[(self.gyro_front + i) % GYRO_SAMPLES];
            out.0 += s.0 / samples as f32;
            out.1 += s.1 / samples as f32;
        }
        (out.0 + x * immediate, out.1 + y * immediate)
    }

    /// The trackball: while its button is held the gyro keeps coasting on the
    /// average of what it was doing, decaying as it goes.
    fn trackball(&mut self, s: &Settings, dt: f32, gx: f32, gy: f32, track_x: bool, track_y: bool) -> (f32, f32) {
        let decay = (-dt * s.trackball_decay).exp2();
        let max = (((1.0 / dt.max(1e-6)) * 0.125) as usize).clamp(1, TRACKBALL_SAMPLES);
        if !track_x && !track_y {
            self.last_abs_x = gx.abs();
            self.last_abs_y = gy.abs();
        }
        let mut out = (gx, gy);
        if track_x {
            let mut sum = 0.0;
            for i in 0..max {
                sum += self.trackball_x[i];
                self.trackball_x[i] *= decay;
            }
            sum /= max as f32;
            // Never faster than the movement that started it.
            if sum.abs() > self.last_abs_x && sum.abs() > 0.0 {
                sum *= self.last_abs_x / sum.abs();
            }
            out.0 = sum;
        } else {
            self.trackball_ix = (self.trackball_ix + 1) % max;
            self.trackball_x[self.trackball_ix] = gx;
        }
        if track_y {
            let mut sum = 0.0;
            for i in 0..max {
                sum += self.trackball_y[i];
                self.trackball_y[i] *= decay;
            }
            sum /= max as f32;
            if sum.abs() > self.last_abs_y && sum.abs() > 0.0 {
                sum *= self.last_abs_y / sum.abs();
            }
            out.1 = sum;
        } else {
            self.trackball_iy = (self.trackball_iy + 1) % max;
            self.trackball_y[self.trackball_iy] = gy;
        }
        out
    }

    /// What one stick contributes to the mouse this tick (JSM's `camSpeed`, with
    /// y counting up).
    /// One stick's contribution, as a mouse displacement and — for a flick bound
    /// for a virtual stick — a camera rate in deg/s.
    fn stick(
        &mut self,
        s: &Settings,
        p: &pad::Settings,
        dt: f32,
        side: usize,
        analog: &Analog,
    ) -> (Vec2, f32) {
        let st = analog.stick_out(side);
        let mouse = match st.mode {
            StickMode::Aim => {
                if !st.pegged {
                    self.sticks[side].acceleration = 1.0;
                }
                let len = (st.x * st.x + st.y * st.y).sqrt();
                if len == 0.0 {
                    return (Vec2::ZERO, 0.0);
                }
                if self.sticks[side].acceleration == 0.0 {
                    self.sticks[side].acceleration = 1.0;
                }
                let accel = self.sticks[side].acceleration;
                let warped = len.powf(s.stick_power);
                let cal = s.real_world_calibration / s.in_game_sens.max(1e-6);
                let out = Vec2::new(
                    st.x / len * warped * s.stick_sens.0 * cal * accel * dt * s.stick_axis_x,
                    st.y / len * warped * s.stick_sens.1 * cal * accel * dt * s.stick_axis_y,
                );
                if st.pegged {
                    let a = accel + s.stick_accel_rate * dt;
                    self.sticks[side].acceleration = a.min(s.stick_accel_cap);
                }
                out
            }
            StickMode::Flick | StickMode::FlickOnly | StickMode::RotateOnly => {
                // A flick bound for a virtual stick is a rate, not a displacement,
                // and a wholly different calculation — see `flick`.
                let turn = self.flick(s, p, dt, side, &st);
                if p.flick_dest != Dest::Mouse {
                    return (Vec2::ZERO, turn);
                }
                Vec2::new(turn, 0.0)
            }
            StickMode::MouseArea => {
                // Pushing the stick moves the pointer by how far it moved, which
                // is a displacement already — no dt.
                let r = s.mouse_ring_radius;
                Vec2::new((st.raw.0 - st.prev_raw.0) * r, (st.raw.1 - st.prev_raw.1) * r)
            }
            _ => Vec2::ZERO,
        };
        (mouse, 0.0)
    }

    /// Flick stick: pushing the stick out snaps the camera to face that way, and
    /// turning it while held traces the camera around.
    /// Returns mouse pixels when `FLICK_STICK_OUTPUT` is `MOUSE`, and a camera rate
    /// in deg/s when it names a virtual stick. The two are not the same sum: a
    /// mouse can be moved any distance in one tick, so the turn is eased out over
    /// `FLICK_TIME`, while a stick can only be pushed so far — so there the turn
    /// becomes "hold it right over at `VIRTUAL_STICK_CALIBRATION` deg/s for however
    /// long the angle takes", and `FLICK_TIME` has nothing to say.
    fn flick(
        &mut self,
        s: &Settings,
        p: &pad::Settings,
        dt: f32,
        side: usize,
        st: &super::analog::StickOut,
    ) -> f32 {
        use std::f32::consts::PI;
        let mode = st.mode;
        let to_stick = p.flick_dest.side().is_some();
        let cal = s.real_world_calibration / s.in_game_sens.max(1e-6);
        // JSM works in radians here and its mouse calibration is per degree. Bound
        // for a stick there is no mouse to calibrate against, so the rotation stays
        // in radians per tick and is converted to deg/s at the end.
        let flick_speed_constant = if to_stick { 1.0 } else { cal * (180.0 / PI) };
        let mut cam = 0.0;

        // Full deflection starts a flick; it takes a little less to keep one.
        let threshold = if self.sticks[side].flick.flicking { 0.9 } else { 1.0 };
        if st.len >= threshold {
            let angle = (-st.x).atan2(st.y);
            if !self.sticks[side].flick.flicking {
                self.sticks[side].flick.flicking = true;
                if mode != StickMode::RotateOnly {
                    let angle = s.initial_flick_angle(angle);
                    let f = &mut self.sticks[side].flick;
                    f.since = self.t;
                    f.delta = angle;
                    f.done = 0.0;
                    f.paying_out = true;
                    f.samples.fill(0.0);
                    f.front = 0;
                }
            } else if flick_rotates(mode) {
                // Already flicking: the stick's turn drags the camera with it.
                let last_angle = (-st.prev_x).atan2(st.prev_y);
                let mut change = angle - last_angle;
                // The short way round, never the long way.
                change = (change + PI).rem_euclid(2.0 * PI) - PI;
                let speed = -(change * flick_speed_constant);
                let step = 0.01;
                let smooth = if s.rotate_smooth_override < 0.0 {
                    (flick_speed_constant * step * 2.0, flick_speed_constant * step * 4.0)
                } else {
                    (flick_speed_constant * s.rotate_smooth_override,
                     flick_speed_constant * s.rotate_smooth_override * 2.0)
                };
                // JoyShock::handleFlickStick targets 64 ms at the turn clock's cadence.
                let samples = ((0.064 / dt.max(1e-6)).ceil() as usize).clamp(1, FLICK_SAMPLES);
                cam = self.smooth_rotation(side, speed, smooth.0, smooth.1, samples);
                if to_stick {
                    // Radians this tick into degrees per second.
                    cam *= 180.0 / (PI * dt.max(1e-6));
                }
            }
        } else {
            self.sticks[side].flick.flicking = false;
        }

        let f = &mut self.sticks[side].flick;
        if to_stick {
            // A stick turns at one speed for as long as the angle needs. Its
            // duration is the angle divided by that speed, in radians because
            // `delta` is.
            let speed = p.calibration;
            let flick_time = Settings::stick_flick_time(f.delta, speed);
            let paying_out = ((self.t - f.since) as f32) <= flick_time && flick_time > 0.0;
            f.paying_out = paying_out;
            if paying_out {
                cam -= if f.delta >= 0.0 { speed } else { -speed };
            }
            return cam;
        }

        // The flick itself, eased over `FLICK_TIME` and paid out a tick at a time.
        let mut percent = ((self.t - f.since) as f32) / s.flick_time.max(1e-6);
        if f.delta.abs() > 0.0 {
            percent /= crate::eval::flick_time_scale(f.delta, s.flick_time_exponent);
        }
        let percent = percent.min(1.0);
        if percent >= 1.0 {
            f.paying_out = false;
        }
        let was = crate::eval::ease_out_quad(f.done);
        f.done = percent;
        cam += (crate::eval::ease_out_quad(percent) - was) * f.delta * cal * -(180.0 / PI);
        cam
    }

    /// The same shape as the gyro smoother, for a flick's rotation.
    fn smooth_rotation(&mut self, side: usize, value: f32, bottom: f32, top: f32, samples: usize) -> f32 {
        let f = &mut self.sticks[side].flick;
        f.front = (f.front + FLICK_SAMPLES - 1) % FLICK_SAMPLES;
        let length = value.abs();
        let immediate = if top <= bottom {
            1.0
        } else {
            ((length - bottom) / (top - bottom)).clamp(0.0, 1.0)
        };
        let smooth = 1.0 - immediate;
        f.samples[f.front] = value * smooth;
        let mut result = 0.0;
        for i in 0..samples {
            result += f.samples[(f.front + i) % FLICK_SAMPLES] / samples as f32;
        }
        result + value * immediate
    }
}
