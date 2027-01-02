//! Hardware-free coverage for the left-stick counter-steer gyro gain (v2).
//! Every input is a synthetic event driven through the real Studio -> JSM path.
//!
//! `u` for the boost is the processed left_stick_left/right direction-pin value
//! (the same value A/D actions compare against their threshold), and the boost
//! above `threshold` follows the shape of the active `stick_curves.left`.

use motion_core::{
    controller_input::StickDirections,
    custom_filters::{FilterConfig, Stage},
    engine::{Engine, InputEvent},
    layers::{self, Layer, LayerMode},
    motion_config::{Curve, FlickDestination, FlickSnap, LeftStickOppositeGain, Stick, Suppress},
    profile::{Profile, TimestampSource},
    stick_curves::{Mode as StickCurveMode, Tuning},
    storage::parse_profile,
    timing::SampleTime,
};
use serde_json::{json, Map, Value};

const DZ: f32 = 0.2;
const RIGHT_DZ: f32 = 0.15;

fn time(ms: u64) -> SampleTime {
    SampleTime { host_ns: ms * 1_000_000, sensor_ns: ms * 1_000_000 }
}

/// Example pointer/mouse profile with deterministic native smoothing off and
/// flat acceleration (fast_multiplier 1). Left deadzone is 0.2, right 0.15.
fn profile() -> Profile {
    let mut p = parse_profile(include_str!("../../../examples/gyro-mouse.toml")).unwrap();
    p.gyro.activation = "always".into();
    p.gyro.smoothing_ms = 0.;
    p.gyro.noise_threshold = 0.;
    p.gyro.timestamp_source = TimestampSource::Sensor;
    p.gyro.counts_per_degree = 10.;
    p.gyro.sensitivity = 1.0;
    p.gyro.vertical_ratio = 1.0;
    p.gyro.jsm_response.smoothing_enabled = Some(false);
    p.gyro.acceleration.fast_multiplier = 1.0;
    p.gyro.acceleration.curve = Curve::Linear;
    p.input.deadzone_left = Some(DZ);
    p.input.deadzone_right = Some(RIGHT_DZ);
    p.input.lstick_deadzone_square = 0.0;
    p.input.rstick_deadzone_square = 0.0;
    p
}

fn gain(max_gain: f32) -> LeftStickOppositeGain {
    gain_with(max_gain, true)
}

/// Enabled boost at threshold 0.5 with the chosen acceleration-exclusion switch.
fn gain_with(max_gain: f32, suppress_accel: bool) -> LeftStickOppositeGain {
    LeftStickOppositeGain { enabled: true, max_gain, threshold: 0.5, suppress_accel }
}

fn raw_stick(value: f32) -> i16 {
    (value * 32767.).round() as i16
}

fn push_left(e: &mut Engine, raw_x: f32) {
    e.process(&InputEvent::Axis { time: time(1), index: 0, value: raw_stick(raw_x) });
}

/// Push both left-stick axes. `raw_y` is in Studio's raw convention (up positive);
/// InputEvent index 1 follows SDL's down-positive convention, so it is negated.
fn push_left_xy(e: &mut Engine, raw_x: f32, raw_y: f32) {
    e.process(&InputEvent::Axis { time: time(1), index: 0, value: raw_stick(raw_x) });
    e.process(&InputEvent::Axis { time: time(1), index: 1, value: raw_stick(-raw_y) });
}

fn push_right_x(e: &mut Engine, ms: u64, raw_x: f32) {
    e.process(&InputEvent::Axis { time: time(ms), index: 2, value: raw_stick(raw_x) });
}

fn gyro_sample(e: &mut Engine, ms: u64, pitch_dps: f32, yaw_dps: f32) {
    e.process(&InputEvent::Gyro {
        time: time(ms),
        value: [pitch_dps.to_radians(), -yaw_dps.to_radians(), 0.],
    });
}

/// Set the left stick, feed one warm-up gyro sample, then return the mouse
/// delta of the following 2 ms sample. Positive yaw is a rightward turn.
fn drive(p: &Profile, raw_left: f32, pitch_dps: f32, yaw_dps: f32) -> [f64; 2] {
    let mut e = Engine::new(p.clone()).unwrap();
    push_left(&mut e, raw_left);
    gyro_sample(&mut e, 2, pitch_dps, yaw_dps);
    gyro_sample(&mut e, 4, pitch_dps, yaw_dps);
    e.frame.mouse_delta
}

fn drive_yaw(p: &Profile, raw_left: f32, yaw_dps: f32) -> [f64; 2] {
    drive(p, raw_left, 0., yaw_dps)
}

/// Effective normalized travel magnitude after the native radial deadzone.
fn processed_magnitude(raw: f32) -> f64 {
    let raw = f64::from(raw);
    let dz = f64::from(DZ);
    if raw.abs() <= dz { 0. } else { (raw.abs() - dz) / (1. - dz) }
}

fn closed(actual: f64, expected: f64, tolerance: f64, what: &str) {
    assert!((actual - expected).abs() <= tolerance, "{what}: actual {actual}, expected {expected} ± {tolerance}");
}

// ── configuration / defaults / validation ──────────────────────────────────

#[test]
fn old_configs_default_to_off_half_threshold_and_serialize_without_the_new_key() {
    let p = parse_profile(include_str!("../../../examples/gyro-mouse.toml")).unwrap();
    let g = p.gyro.motion.left_stick_opposite_gain;
    assert!(!g.enabled, "legacy profile must not enable the feature");
    assert_eq!(g.max_gain, 2.0);
    assert_eq!(g.threshold, 0.5);
    assert!(g.suppress_accel, "legacy profile without the switch keeps the v3 exclusion behavior");
    let toml = toml::to_string(&p).unwrap();
    assert!(!toml.contains("left_stick_opposite_gain"), "default value must not be written: {toml}");
    let again = parse_profile(&toml).unwrap();
    assert_eq!(again.gyro.motion.left_stick_opposite_gain, g);

    // A v1 config already enabled the feature but has no threshold key: it
    // loads with the new default 0.5, and enabled settings serialize it.
    let legacy_enabled = format!(
        "{}\n[gyro.motion.left_stick_opposite_gain]\nenabled = true\nmax_gain = 2.0\n",
        include_str!("../../../examples/gyro-mouse.toml")
    );
    let loaded = parse_profile(&legacy_enabled).unwrap();
    let g = loaded.gyro.motion.left_stick_opposite_gain;
    assert!(g.enabled);
    assert_eq!(g.max_gain, 2.0);
    assert_eq!(g.threshold, 0.5);
    assert!(g.suppress_accel, "a v3 enabled section without suppress_accel loads as true");
    assert!(!g.is_default());
    let written = toml::to_string(&loaded).unwrap();
    assert!(written.contains("threshold = 0.5"), "enabled config writes threshold: {written}");
    assert!(written.contains("suppress_accel = true"), "enabled config states the switch explicitly: {written}");
    assert_eq!(parse_profile(&written).unwrap().gyro.motion.left_stick_opposite_gain, g);
}

#[test]
fn suppress_accel_profile_round_trips_with_live_like_values_and_legacy_defaults_true() {
    // Mirrors the live section's values (threshold .1, max_gain 1.5) written by
    // the toggle build or by an older build that never knew `suppress_accel`.
    let legacy = format!(
        "{}
[gyro.motion.left_stick_opposite_gain]
enabled = true
max_gain = 1.5
threshold = 0.1
",
        include_str!("../../../examples/gyro-mouse.toml")
    );
    let loaded = parse_profile(&legacy).unwrap();
    let g = loaded.gyro.motion.left_stick_opposite_gain;
    assert!(g.enabled);
    assert_eq!(g.max_gain, 1.5);
    assert_eq!(g.threshold, 0.1);
    assert!(g.suppress_accel, "missing key defaults to true");
    let written = toml::to_string(&loaded).unwrap();
    assert!(written.contains("suppress_accel = true"), "{written}");
    assert!(written.contains("max_gain = 1.5"), "{written}");
    assert_eq!(parse_profile(&written).unwrap().gyro.motion.left_stick_opposite_gain, g);

    // Explicit false survives a full Profile serialize -> parse round trip and
    // keeps the other live-like fields untouched.
    let mut stacked = loaded.clone();
    stacked.gyro.motion.left_stick_opposite_gain.suppress_accel = false;
    let written = toml::to_string(&stacked).unwrap();
    assert!(written.contains("suppress_accel = false"), "{written}");
    assert!(written.contains("threshold = 0.1"), "{written}");
    let again = parse_profile(&written).unwrap();
    let back = again.gyro.motion.left_stick_opposite_gain;
    assert_eq!(back, stacked.gyro.motion.left_stick_opposite_gain);
    assert!(!back.suppress_accel);
    assert_eq!(back.max_gain, 1.5);
    assert_eq!(back.threshold, 0.1);

    // A default/off profile still omits the whole section, and an old off
    // profile loads with suppress_accel=true.
    let off = profile();
    assert!(off.gyro.motion.left_stick_opposite_gain.suppress_accel);
    let off_written = toml::to_string(&off).unwrap();
    assert!(!off_written.contains("left_stick_opposite_gain"), "{off_written}");
    assert_eq!(parse_profile(&off_written).unwrap().gyro.motion.left_stick_opposite_gain.suppress_accel, true);

    // Disabled section without the key also loads true (field default inside
    // an otherwise explicit table).
    let old_off = format!(
        "{}
[gyro.motion.left_stick_opposite_gain]
enabled = false
max_gain = 2.0
threshold = 0.1
",
        include_str!("../../../examples/gyro-mouse.toml")
    );
    let g = parse_profile(&old_off).unwrap().gyro.motion.left_stick_opposite_gain;
    assert!(!g.enabled && g.suppress_accel);
}

#[test]
fn disabled_or_one_times_is_the_unmodified_output() {
    let off = profile();
    let mut explicit_off = profile();
    explicit_off.gyro.motion.left_stick_opposite_gain = LeftStickOppositeGain { enabled: false, max_gain: 3.0, threshold: 0.0, suppress_accel: true };
    let mut one = profile();
    one.gyro.motion.left_stick_opposite_gain = LeftStickOppositeGain { enabled: true, max_gain: 1.0, threshold: 0.5, suppress_accel: true };
    let base = drive_yaw(&off, -0.68, 100.);
    for p in [explicit_off, one] {
        let d = drive_yaw(&p, -0.68, 100.);
        assert_eq!(d, base);
    }
}

// ── threshold / direction / ramp ──────────────────────────────────────────

#[test]
fn opposite_left_stick_boosts_only_above_threshold_and_against_the_turn() {
    // Pure horizontal: raw .60 -> processed .50 (at threshold, no boost);
    // raw .64 -> processed .55 -> s=.1 -> k=1.1; raw .68 -> processed .60 ->
    // s=.2 -> k=1.2; raw 1.0 -> s=1 -> k=2 (max_gain=2, linear curve, T=.5).
    let mut on = profile();
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    let right_base = drive_yaw(&off, -0.68, 100.);
    assert!(right_base[0] > 0., "positive yaw must move the mouse right: {right_base:?}");
    closed(right_base[0], 2.0, 1e-4, "100 dps * 2 ms * 10 counts/deg: baseline right");
    closed(drive_yaw(&on, -1.0, 100.)[0], right_base[0] * 2.0, 1e-3, "full left stick: k=2");
    closed(drive_yaw(&off, -1.0, 100.)[0], right_base[0], 1e-9, "disabled full left stick stays baseline");

    // At / below threshold: strict u > .5. raw .60 is processed .50 exactly.
    for raw in [-0.15, -0.20, -0.30, -0.44, -0.50, -0.59, -0.60] {
        closed(drive_yaw(&on, raw, 100.)[0], right_base[0], 1e-9, &format!("right turn below/at threshold raw {raw}"));
    }
    closed(drive_yaw(&on, -0.64, 100.)[0], right_base[0] * 1.1, 1e-3, "processed .55 gives k=1.1");
    closed(drive_yaw(&on, -0.68, 100.)[0], right_base[0] * 1.2, 1e-3, "processed .60 gives k=1.2");
    closed(drive_yaw(&on, -0.80, 100.)[0], right_base[0] * 1.5, 1e-3, "processed .75 gives k=1.5");
    closed(drive_yaw(&on, -0.88, 100.)[0], right_base[0] * 1.7, 1e-3, "processed .85 gives k=1.7");
    closed(drive_yaw(&on, -1.0, 100.)[0], right_base[0] * 2.0, 1e-3, "processed 1 gives k=2");

    // Turning right with the stick pushed right as well: same direction.
    closed(drive_yaw(&on, 0.68, 100.)[0], right_base[0], 1e-9, "same direction stays unboosted");
    closed(drive_yaw(&on, 0.0, 100.)[0], right_base[0], 1e-9, "centred stick stays unboosted");

    // Turning left (negative final yaw). Stick right is against the turn.
    let left_base = drive_yaw(&off, 0.68, -100.);
    assert!(left_base[0] < 0., "negative yaw must move the mouse left: {left_base:?}");
    closed(left_base[0], -2.0, 1e-4, "baseline left");
    closed(drive_yaw(&on, 0.64, -100.)[0], left_base[0] * 1.1, 1e-3, "left turn raw .64: k=1.1");
    closed(drive_yaw(&on, 0.68, -100.)[0], left_base[0] * 1.2, 1e-3, "left turn raw .68: k=1.2");
    closed(drive_yaw(&on, 0.80, -100.)[0], left_base[0] * 1.5, 1e-3, "left turn processed .75: k=1.5");
    closed(drive_yaw(&on, 1.0, -100.)[0], left_base[0] * 2.0, 1e-3, "left turn full right stick: k=2");
    for raw in [0.0, 0.15, 0.44, 0.59, 0.60] {
        closed(drive_yaw(&on, raw, -100.)[0], left_base[0], 1e-9, &format!("left turn below/at threshold raw {raw}"));
    }
    closed(drive_yaw(&on, -0.68, -100.)[0], left_base[0], 1e-9, "left turn same direction stays unboosted");
}

#[test]
fn boost_rises_continuously_from_threshold_along_the_linear_curve() {
    let mut on = profile();
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let base = drive_yaw(&off, -1.0, 100.)[0];

    // Raw .60 = processed .50 (threshold, k=1); raw 1.0 = processed 1 (k=2).
    let mut previous = base;
    for step in 0..=10 {
        let raw = 0.60 + 0.04 * step as f32;
        let u = processed_magnitude(raw).min(1.);
        let expected_t = if u <= 0.5 { 0. } else { (u - 0.5) / 0.5 };
        let got = drive_yaw(&on, -raw, 100.)[0];
        closed(got, base * (1.0 + expected_t), 1e-3, &format!("raw {raw:.2} u {u:.3} t {expected_t:.3}"));
        assert!(got + 1e-9 >= previous, "boost must be monotonic at raw {raw:.2}: {got} < {previous}");
        previous = got;
    }
    closed(previous, base * 2.0, 1e-3, "full travel reaches max_gain");
    // Threshold .5, processed values .55/.60/.75/1.0 with linear max 2.
    for (raw, k) in [(0.64, 1.1), (0.68, 1.2), (0.80, 1.5)] {
        closed(drive_yaw(&on, -raw, 100.)[0], base * k, 1e-3, &format!("raw {raw} expected k {k}"));
    }
    // max_gain scales the same post-threshold ramp:
    // max 3 at u=.75 -> s=.5 -> k=1+2*.5=2.0; full u=1 -> k=3.
    let mut three = on.clone();
    three.gyro.motion.left_stick_opposite_gain = gain(3.0);
    closed(drive_yaw(&three, -0.80, 100.)[0], base * 2.0, 1e-3, "max_gain 3 at u=.75 gives k=2.0");
    closed(drive_yaw(&three, -0.68, 100.)[0], base * 1.4, 1e-3, "max_gain 3 at u=.60 gives k=1.4");
    closed(drive_yaw(&three, -1.0, 100.)[0], base * 3.0, 1e-3, "max_gain 3 at full travel gives k=3.0");
}

#[test]
fn threshold_zero_degrades_to_the_v1_linear_formula() {
    let mut on = profile();
    on.gyro.motion.left_stick_opposite_gain = LeftStickOppositeGain { enabled: true, max_gain: 2.0, threshold: 0.0, suppress_accel: true };
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let base = drive_yaw(&off, 1.0, 100.)[0]; // gain off baseline; stick direction is irrelevant to it
    for raw in [0.28, 0.44, 0.68, 0.80, 1.0] {
        let u = processed_magnitude(raw);
        let expected = base * (1.0 + u); // v1: k=1+(max_gain-1)*|processed x|
        closed(drive_yaw(&on, -raw, 100.)[0], expected, 1e-3, &format!("T=0 raw {raw} u {u:.3}"));
    }
}

#[test]
fn eight_way_uses_the_same_magnitude_pin_as_actions_and_axis_threshold_uses_x() {
    let mut eight = profile();
    eight.gyro.motion.left_stick_opposite_gain = gain(2.0);
    eight.input.lstick_directions = StickDirections::EightWay;
    eight.input.lstick_overlap_degrees = Some(60.0);
    eight.actions = vec![
        serde_json::from_value(json!({"name":"左移","input":"left_stick_left","output":"key:A","threshold":0.5,"trigger":"down","trigger_ms":250,"sustain":true})).unwrap(),
        serde_json::from_value(json!({"name":"右移","input":"left_stick_right","output":"key:D","threshold":0.5,"trigger":"down","trigger_ms":250,"sustain":true})).unwrap(),
    ];
    // Processed diagonal (-0.36,-0.36): |x|=.36 (<.5) but magnitude m=.509>0.5,
    // and it lies inside the left sector because |x| > tan(15°)*|y|. A fires
    // on the same pin value u=m that the gain compares against T=.5.
    let (tx, ty) = (-0.36f32, -0.36f32);
    let m_target = (tx * tx + ty * ty).sqrt();
    let raw_scale = DZ + (1.0 - DZ) * m_target;
    let raw_x = raw_scale * tx / m_target;
    let raw_y = raw_scale * ty / m_target;
    let mut e = Engine::new(eight.clone()).unwrap();
    push_left_xy(&mut e, raw_x, raw_y);
    assert!(e.input_value("left_stick_left") > 0.5, "pin value {} should exceed action threshold", e.input_value("left_stick_left"));
    assert!((e.input_value("left_stick_left") - m_target).abs() < 2e-3, "pin is the vector magnitude");
    assert!(e.frame.held.contains("key:A"), "A must fire at the same processed magnitude: {:?}", e.frame.held);
    assert!(!e.frame.held.contains("key:D"));
    gyro_sample(&mut e, 2, 0., 100.);
    gyro_sample(&mut e, 4, 0., 100.);
    let boosted = e.frame.mouse_delta[0];
    let u = f64::from(m_target);
    let k = 1.0 + (u - 0.5) / 0.5;
    closed(boosted, 2.0 * k, 1e-2, "eight-way diagonal boost follows magnitude pin u, not |x|=.36");

    // axis_threshold: left pin = max(-x,0) = .36, below .5. A does not fire
    // and the same diagonal physical input gets no boost (|v| .509 ignored).
    let mut axis = eight.clone();
    axis.input.lstick_directions = StickDirections::AxisThreshold;
    let mut e = Engine::new(axis.clone()).unwrap();
    push_left_xy(&mut e, raw_x, raw_y);
    assert!((e.input_value("left_stick_left") - 0.36).abs() < 2e-3, "axis pin is x projection: {}", e.input_value("left_stick_left"));
    assert!(!e.frame.held.contains("key:A"), "A must not fire when x projection is below .5");
    gyro_sample(&mut e, 2, 0., 100.);
    gyro_sample(&mut e, 4, 0., 100.);
    closed(e.frame.mouse_delta[0], 2.0, 1e-3, "axis_threshold diagonal below threshold stays unboosted");
}

// ── curves / tuning / acceleration / scripts ───────────────────────────────

#[test]
fn boost_excludes_the_active_half_axis_from_acceleration_v3() {
    // Rising acceleration: 50 dps = 1x, 100 dps = 2x; at 75 dps the curve gives
    // gx=1.5 -> 112.5 dps -> 2.25 counts per 2 ms sample at 10 counts/deg.
    // v2 multiplied the accelerated rate by factor 1.2 -> 2.7 counts.
    // v3 divides the activated x by the actual gx: rate = 2.25 * 1.2 / 1.5
    // = 1.8 counts = unaccelerated 75 dps * factor 1.2 * 2 ms * 10.
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.start_dps = 50.0;
    on.gyro.acceleration.full_dps = 100.0;
    on.gyro.acceleration.curve = Curve::Linear;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    let base = drive_yaw(&off, -0.68, 75.);
    closed(base[0], 2.25, 1e-3, "75 dps * 1.5 curve * 2 ms * 10 counts/deg");
    let boosted = drive_yaw(&on, -0.68, 75.);
    closed(boosted[0], base[0] * 1.2 / 1.5, 1e-3, "v3: base * factor / gx = 2.25 * 1.2 / 1.5");
    closed(boosted[0], 1.8, 1e-3, "unaccelerated 75 dps * factor 1.2 * 2 ms * 10");
    assert!(boosted[0] < base[0], "factor 1.2 is smaller than gx 1.5: ratio factor/gx = 0.8 is not clamped");
    // Same direction, centred stick, below threshold and exactly at threshold
    // keep the normal acceleration (gx=1.5).
    for raw in [0.68, 0.0, -0.59, -0.60] {
        closed(drive_yaw(&on, raw, 75.)[0], base[0], 1e-9, &format!("not boosted at left raw {raw}: keeps accelerated rate"));
    }
    // The other turn direction with the stick agreeing also keeps acceleration.
    closed(drive_yaw(&on, -0.68, -75.)[0], -base[0], 1e-9, "leftward turn with stick left stays accelerated");
    // Full travel: factor 2 on the same gx=1.5 -> base * 2 / 1.5 = 3.0 counts.
    closed(drive_yaw(&on, -1.0, 75.)[0], base[0] * 2.0 / 1.5, 1e-3, "full travel factor 2 excludes gx 1.5");
    closed(drive_yaw(&on, -1.0, 75.)[0], 3.0, 1e-3, "unaccelerated 75 dps * factor 2");
    // Full-speed sample where gx reaches fast_multiplier=2: raw 100 dps ->
    // 4.0 counts accelerated baseline; full stick factor 2 -> 4.0 counts
    // unaccelerated*factor (base * 2 / 2). Partial stick factor 1.2 -> 2.4.
    let full_base = drive_yaw(&off, -1.0, 100.);
    closed(full_base[0], 4.0, 1e-3, "100 dps * gx 2 * 2 ms * 10");
    closed(drive_yaw(&on, -1.0, 100.)[0], full_base[0] * 2.0 / 2.0, 1e-3, "full speed gx=fast 2, factor 2");
    closed(drive_yaw(&on, -1.0, 100.)[0], 4.0, 1e-3, "unaccelerated 100 dps * factor 2");
    closed(drive_yaw(&on, -0.68, 100.)[0], full_base[0] * 1.2 / 2.0, 1e-3, "full speed gx=fast 2, partial factor 1.2 -> 2.4 counts");
    assert_eq!(drive_yaw(&on, -0.68, 0.)[0], 0.0, "zero output stays zero even above threshold");
}

#[test]
fn flat_acceleration_fast_one_gives_the_same_result_as_v2() {
    let mut on = profile(); // fast_multiplier=1.0 already: gx=1
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let base = drive_yaw(&off, -0.68, 75.);
    closed(base[0], 1.5, 1e-3, "flat acceleration: 75 dps * 2 ms * 10");
    let boosted = drive_yaw(&on, -0.68, 75.);
    closed(boosted[0], base[0] * 1.2, 1e-3, "gx=1: v3 equals v2 factor 1.2");
    closed(boosted[0], 1.8, 1e-3, "flat acceleration boosted counts");
}

#[test]
fn pitch_keeps_acceleration_when_boosted_yaw_is_compensated() {
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.start_dps = 50.0;
    on.gyro.acceleration.full_dps = 100.0;
    on.gyro.acceleration.curve = Curve::Linear;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // yaw 75 and pitch 40 -> shared speed before acceleration 85 dps -> gx=1.7.
    let base = drive(&off, -0.68, 40., 75.);
    closed(base[0], 75. * 1.7 * 0.002 * 10., 1e-3, "accelerated yaw x with gx 1.7");
    assert!(base[1].abs() > 0.5, "pitch sample must move vertical axis: {base:?}");
    closed(base[1].abs(), 40. * 1.7 * 0.002 * 10., 1e-3, "accelerated pitch y with gx 1.7");
    let boosted = drive(&on, -0.68, 40., 75.);
    closed(boosted[0], base[0] * 1.2 / 1.7, 1e-3, "boosted yaw excludes gx 1.7: base * 1.2 / 1.7");
    assert_eq!(boosted[1], base[1], "vertical output is bit-for-bit unchanged: only x is compensated");
    assert_ne!(base[0], boosted[0], "x was actually compensated");

    // Pitch-only with acceleration: x stays zero, y keeps the full accelerated value.
    let base_pitch = drive(&off, -0.68, 40., 0.);
    let boosted_pitch = drive(&on, -0.68, 40., 0.);
    assert_eq!(boosted_pitch[0], 0.0, "zero yaw stays exactly zero");
    assert_eq!(boosted_pitch[1], base_pitch[1], "pitch-only keeps acceleration untouched");
    // Pitch-only 40 dps is below the acceleration start 50 -> gx=1.0 -> 0.8 counts.
    closed(base_pitch[1].abs(), 40. * 1.0 * 0.002 * 10., 1e-3, "pitch-only 40 dps below start keeps gx 1");
    // Pitch-only 60 dps is accelerated: gx=1+(60-50)/(100-50)=1.2 -> 1.44 counts.
    let base_pitch60 = drive(&off, -0.68, 60., 0.);
    let boosted_pitch60 = drive(&on, -0.68, 60., 0.);
    closed(base_pitch60[1].abs(), 60. * 1.2 * 0.002 * 10., 1e-3, "pitch-only 60 dps is accelerated by gx 1.2");
    assert_eq!(boosted_pitch60[1], base_pitch60[1], "pitch-only 60 keeps its acceleration");
    assert_eq!(boosted_pitch60[0], 0.0, "no yaw means no x compensation");
}

#[test]
fn bezier_acceleration_reports_its_actual_multiplier_as_gx() {
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.curve = Curve::Bezier;
    // One cubic segment, flat at 1.8 across all speeds: eases 0->200 dps.
    on.gyro.acceleration.bezier_points = vec![[0.0, 1.8], [100.0 / 3.0, 1.8], [200.0 / 3.0, 1.8], [200.0, 1.8]];
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // Bezier callback multiplier is 1.8 (not the linear curve's 1.5 and not
    // fast_multiplier 2). Unboosted: 75 * 1.8 * 2 ms * 10 = 2.7 counts.
    let base = drive_yaw(&off, -0.68, 75.);
    closed(base[0], 2.7, 1e-2, "bezier gx 1.8 on unboosted yaw");
    let boosted = drive_yaw(&on, -0.68, 75.);
    closed(boosted[0], base[0] * 1.2 / 1.8, 2e-2, "bezier multiplier gx=1.8 used by compensation");
    closed(boosted[0], 1.8, 2e-2, "unaccelerated 75 dps * factor 1.2");
    // Same-direction sample keeps the Bezier accelerated rate.
    closed(drive_yaw(&on, 0.68, 75.)[0], base[0], 2e-2, "same direction keeps bezier acceleration");
}

#[test]
fn after_builtin_linear_script_compensation_is_exact_with_acceleration() {
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.start_dps = 50.0;
    on.gyro.acceleration.full_dps = 100.0;
    on.gyro.acceleration.curve = Curve::Linear;
    on.gyro.sensitivity = 1.0;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    on.gyro.motion.custom_filters = vec![after_filter("fn process(s,p){[-s.x * 2.0, s.y, 0.0]}")];
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // after_builtin path: native gain uses min_sens=1, max_sens=fast 2.
    // raw 100 dps -> gx=2 -> pre-script 200 dps -> script flips/doubles to -400
    // -> 8 counts. Stick right opposes the final leftward yaw.
    let base = drive_yaw(&off, 0.68, 100.);
    closed(base[0], -8.0, 1e-3, "accelerated baseline after linear flip script");
    let boosted = drive_yaw(&on, 0.68, 100.);
    // Exact: -8 * factor 1.2 / gx 2 = -4.8 counts = unaccelerated raw 100 *
    // script -2 * factor 1.2 * 2 ms * 10. The linear script commutes with the
    // post-compensation factor/gx.
    closed(boosted[0], base[0] * 1.2 / 2.0, 1e-3, "linear flip script: base * factor / gx exact");
    closed(boosted[0], -4.8, 1e-3, "snapshot: unaccelerated scripted -200 dps * factor 1.2");
    // Stick left agrees with the scripted leftward result: no compensation or
    // boost, the accelerated scripted baseline stays.
    closed(drive_yaw(&on, -0.68, 100.)[0], base[0], 1e-9, "same direction as scripted output keeps accelerated baseline");
}

#[test]
fn after_builtin_nonlinear_script_post_compensation_is_an_approximation_snapshot() {
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.start_dps = 50.0;
    on.gyro.acceleration.full_dps = 100.0;
    on.gyro.acceleration.curve = Curve::Linear;
    on.gyro.sensitivity = 1.0;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    on.gyro.motion.custom_filters = vec![after_filter("fn process(s,p){[s.x * s.x / 100.0, s.y, 0.0]}")];
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // Accelerated native sample: raw+gx 100*2=200 dps -> nonlinear script
    // F(200)=200^2/100=400 dps -> 8 counts unboosted.
    let base = drive_yaw(&off, -0.68, 100.);
    closed(base[0], 8.0, 1e-2, "accelerated nonlinear scripted baseline F(200)");
    // v3 multiplies the script output by factor/gx = 1.2/2 = 0.6 post script:
    // 8 * 0.6 = 4.8 counts. Snapshot locks this post-compensation approximation.
    let boosted = drive_yaw(&on, -0.68, 100.);
    closed(boosted[0], base[0] * 1.2 / 2.0, 1e-2, "post-script approximation is exactly base * factor/gx");
    closed(boosted[0], 4.8, 1e-2, "snapshot: nonlinear script post-compensation = 4.8 counts");
    // Ideal removal before the nonlinear script would be F(raw 100)*1.2 =
    // 100*1.2=120 dps -> 2.4 counts. The post-compensation approximation lands
    // on 4.8, not on the ideal 2.4: pinned as an approximation, not exact.
    let mut ideal = on.clone();
    ideal.gyro.acceleration.fast_multiplier = 1.0;
    let ideal_out = drive_yaw(&ideal, -0.68, 100.);
    closed(ideal_out[0], 2.4, 1e-2, "ideal unaccelerated nonlinear script F(100)*1.2");
    assert!((boosted[0] - ideal_out[0]).abs() > 1.0, "nonlinear post-compensation differs from ideal removal: actual {} ideal {}", boosted[0], ideal_out[0]);
}

#[test]
fn layer_acceleration_override_drives_the_compensated_gx() {
    let mut base = profile();
    base.gyro.acceleration.fast_multiplier = 2.0;
    base.gyro.acceleration.start_dps = 50.0;
    base.gyro.acceleration.full_dps = 100.0;
    base.gyro.acceleration.curve = Curve::Linear;
    base.gyro.motion.left_stick_opposite_gain = gain(2.0);
    base.layers = vec![layer("fast3", "三倍加速层", "left_shoulder", json!({"gyro": {"acceleration": {"fast_multiplier": 3.0, "start_dps": 50.0, "full_dps": 100.0, "curve": "linear"}}}))];
    let resolved = layers::resolve(&base, &[0]).unwrap();
    assert_eq!(resolved.gyro.acceleration.fast_multiplier, 3.0);
    assert_eq!(resolved.gyro.motion.left_stick_opposite_gain.max_gain, 2.0);
    let mut off = resolved.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    // Full speed 100 dps: layer gx is 3 -> unboosted 100*3*2ms*10 = 6.0 counts.
    let base_layer = drive_yaw(&off, -0.68, 100.);
    closed(base_layer[0], 6.0, 1e-3, "layer gx=3 unboosted accelerated baseline");
    // factor 1.2 on layer gx 3 -> 6 * 1.2 / 3 = 2.4 counts. If the engine
    // wrongly used the base gx=2 it would emit 6 * 1.2 / 2 = 3.6 counts.
    let boosted = drive_yaw(&resolved, -0.68, 100.);
    closed(boosted[0], base_layer[0] * 1.2 / 3.0, 1e-3, "compensation uses active layer gx=3");
    closed(boosted[0], 2.4, 1e-3, "unaccelerated 100 dps * factor 1.2");
    assert!((boosted[0] - 3.6).abs() > 0.5, "must not use base gx=2");
}

#[test]
fn pitch_is_unchanged_and_zero_yaw_gets_no_boost() {
    let mut on = profile();
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    let base = drive(&off, -0.68, 40., 100.);
    let boosted = drive(&on, -0.68, 40., 100.);
    assert!(base[1].abs() > 0.1, "pitch sample must move the vertical axis: {base:?}");
    assert_eq!(boosted[1], base[1], "vertical mouse delta is untouched by the horizontal gain");
    closed(boosted[0], base[0] * 1.2, 1e-3, "horizontal boost k=1.2 alongside pitch");

    let base_pitch = drive(&off, -0.68, 40., 0.);
    let boosted_pitch = drive(&on, -0.68, 40., 0.);
    assert_eq!(boosted_pitch[0], 0.0, "zero yaw output stays exactly zero even above threshold");
    assert_eq!(boosted_pitch[1], base_pitch[1], "pitch untouched when yaw is zero");
    assert_eq!(drive(&on, -1.0, 0., 0.), [0., 0.]);
}

fn after_filter(source: &str) -> FilterConfig {
    FilterConfig { id: "after".into(), name: "After".into(), stage: Stage::AfterBuiltin, source: source.into(), ..Default::default() }
}

#[test]
fn after_builtin_script_sets_the_final_direction_and_boost_comes_after_it() {
    // Script doubles and flips x. Stick right yields processed u=.60 -> s=.2;
    // max 2.5 -> k=1+1.5*.2=1.3. Baseline after script/base sensitivity is
    // -8 counts, boosted -10.4 counts. Direction is judged on the scripted
    // final velocity (left against the right stick), not on raw gyro sign.
    let mut on = profile();
    on.gyro.sensitivity = 2.0;
    on.gyro.motion.left_stick_opposite_gain = gain(2.5);
    on.gyro.motion.custom_filters = vec![after_filter("fn process(s,p){[-s.x * 2.0, s.y, 0.0]}")];
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    let base = drive_yaw(&off, 0.68, 100.);
    assert!(base[0] < 0., "after_builtin flip must make the final yaw left: {base:?}");
    closed(base[0], -8.0, 1e-3, "100 dps * 2 script * 2 base sensitivity * 2 ms * 10 counts");
    let boosted = drive_yaw(&on, 0.68, 100.);
    closed(boosted[0], base[0] * 1.3, 1e-3, "boost follows the script: k=1.3 on the final leftward yaw");
    closed(boosted[0], -10.4, 1e-3, "scripted -400 dps * 1.3 * 2 ms * 10");
    closed(drive_yaw(&on, -0.68, 100.)[0], base[0], 1e-9, "same direction as the scripted output stays unboosted");
    // Also prove the scripted direction is what counts: the raw rightward yaw
    // is same-direction with the right stick, yet after the flip the boost applies.
    assert!(boosted[0] < base[0], "flipped final output receives the boost");
}

#[test]
fn scripts_that_do_not_touch_yaw_keep_the_boost() {
    let mut on = profile();
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    on.gyro.motion.custom_filters = vec![after_filter("fn process(s,p){[s.x, s.y + 5.0, 0.0]}")];
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let base = drive_yaw(&off, -0.68, 100.);
    let boosted = drive_yaw(&on, -0.68, 100.);
    closed(base[0], 2.0, 1e-3, "pass-through yaw script baseline");
    closed(boosted[0], base[0] * 1.2, 1e-3, "boost k=1.2 still applies after a pass-through after_builtin script");
}

#[test]
fn invert_x_reclassifies_direction_from_the_final_velocity() {
    let mut on = profile();
    on.gyro.motion.invert_x = true;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    let right_turn = drive_yaw(&off, 0.68, 100.);
    assert!(right_turn[0] < 0., "invert_x must flip a rightward physical turn to leftward output: {right_turn:?}");
    closed(right_turn[0], -2.0, 1e-4, "inverted baseline");
    closed(drive_yaw(&on, 0.68, 100.)[0], right_turn[0] * 1.2, 1e-3, "invert_x: stick right vs final left gets k=1.2");
    closed(drive_yaw(&on, -0.68, 100.)[0], right_turn[0], 1e-9, "invert_x: stick left with final left stays unboosted");
    let left_turn = drive_yaw(&off, -0.68, -100.);
    assert!(left_turn[0] > 0., "invert_x must flip a leftward physical turn to rightward output: {left_turn:?}");
    closed(drive_yaw(&on, -0.68, -100.)[0], left_turn[0] * 1.2, 1e-3, "invert_x: stick left vs final right gets k=1.2");
    closed(drive_yaw(&on, 0.68, -100.)[0], left_turn[0], 1e-9, "invert_x: stick right with final right stays unboosted");
}

#[test]
fn invert_x_reclassifies_direction_and_excludes_acceleration_v3() {
    let mut on = profile();
    on.gyro.acceleration.fast_multiplier = 2.0;
    on.gyro.acceleration.start_dps = 50.0;
    on.gyro.acceleration.full_dps = 100.0;
    on.gyro.acceleration.curve = Curve::Linear;
    on.gyro.motion.invert_x = true;
    on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut off = on.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // Physical right yaw 75 dps -> final velocity.x negative after invert_x.
    let right_turn = drive_yaw(&off, 0.68, 75.);
    closed(right_turn[0], -2.25, 1e-3, "invert_x accelerated baseline: -75 dps * gx 1.5");
    // Stick right (+.6) is against the inverted final leftward velocity:
    // compensate gx=1.5 and apply factor 1.2 -> -2.25 * 1.2 / 1.5 = -1.8.
    let boosted = drive_yaw(&on, 0.68, 75.);
    closed(boosted[0], right_turn[0] * 1.2 / 1.5, 1e-3, "invert_x: stick right vs final left compensated by gx 1.5");
    closed(boosted[0], -1.8, 1e-3, "unaccelerated inverted 75 dps * factor 1.2");
    // Stick left with physical right yaw: final screen velocity and stick are
    // both negative -> same direction, keeps accelerated -2.25.
    closed(drive_yaw(&on, -0.68, 75.)[0], right_turn[0], 1e-9, "invert_x: same direction keeps acceleration");
    // Physical left yaw -75 -> final positive. Stick left (negative) is against
    // final positive, so it gets compensated; stick right keeps acceleration.
    let left_turn = drive_yaw(&off, -0.68, -75.);
    closed(left_turn[0], 2.25, 1e-3, "invert_x positive final accelerated baseline");
    closed(drive_yaw(&on, -0.68, -75.)[0], left_turn[0] * 1.2 / 1.5, 1e-3, "invert_x: stick left vs final right compensated");
    closed(drive_yaw(&on, 0.68, -75.)[0], left_turn[0], 1e-9, "invert_x: stick right vs final right keeps acceleration");
}

#[test]
fn points_curve_shapes_the_boost_and_tuning_is_not_consumed() {
    let mut plain = profile();
    plain.gyro.motion.left_stick_opposite_gain = gain(2.0);
    plain.stick_curves.left.mode = StickCurveMode::Points;
    plain.stick_curves.left.points = vec![[0., 0.], [0.5, 0.25], [1., 1.]];
    let mut tuned = plain.clone();
    tuned.stick_curves.left.tuning = Tuning { sensitivity: 1.8, vertical_ratio: 0.3, preserve_max: true, output_square: Some(0.4) };
    let mut off = plain.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // raw .68 -> u=.6 -> s=.2. The slow points shape sits below linear at .2,
    // so the boost is smaller than the linear k=1.2 but still above 1.
    let base = drive_yaw(&off, -0.68, 100.)[0];
    let shaped = drive_yaw(&plain, -0.68, 100.)[0];
    let tuned_out = drive_yaw(&tuned, -0.68, 100.)[0];
    assert!(shaped > base, "curve still boosts above threshold: {shaped} vs {base}");
    assert!(shaped < base * 1.2, "slow shape should boost less than linear at s=.2: {shaped} vs {}", base * 1.2);
    closed(shaped, base * 1.1, 1e-2, "points shape at s=.2 is about t=.1 -> k=1.1");
    assert_eq!(shaped, tuned_out, "tuning (sensitivity/vertical_ratio/preserve_max/output_square) must not change the boost shape");
    // Full travel still reaches max_gain regardless of the curve shape/tuning.
    closed(drive_yaw(&plain, -1.0, 100.)[0], 4.0, 1e-3, "full travel k=2 with points shape");
    closed(drive_yaw(&tuned, -1.0, 100.)[0], 4.0, 1e-3, "full travel k=2 with tuning ignored");
    // The same curve is not applied to the pitch axis or threshold gating.
    closed(drive_yaw(&plain, -0.60, 100.)[0], base, 1e-9, "at threshold still k=1 under nonlinear curve");
}

// ── layers / cache rebuild ─────────────────────────────────────────────────

fn layer(id: &str, name: &str, input: &str, settings: Value) -> Layer {
    Layer {
        id: id.into(),
        name: name.into(),
        input: input.into(),
        activation_mode: LayerMode::Hold,
        exit_input: None,
        activation_threshold: 0.5,
        activation_hysteresis: 0.1,
        settings: settings.as_object().unwrap().clone() as Map<String, Value>,
        actions: vec![],
        disabled_inputs: vec![],
        patch: None,
    }
}

#[test]
fn gain_is_inherited_through_trigger_layers_and_applied_after_switching() {
    // Mirrors the real profile: both trigger layers override gyro acceleration
    // and flick without touching the gain. Threshold .5 and max 2.5 inherit;
    // raw .68 -> u=.6 -> s=.2 -> k=1+1.5*.2=1.3.
    let mut base = profile();
    base.gyro.acceleration.fast_multiplier = 2.0;
    base.gyro.acceleration.start_dps = 50.0;
    base.gyro.acceleration.full_dps = 100.0;
    base.gyro.acceleration.curve = Curve::Linear;
    base.gyro.motion.left_stick_opposite_gain = gain(2.5);
    let gyro_override = json!({
        "gyro": {
            "acceleration": {"fast_multiplier": 2.0, "start_dps": 50.0, "full_dps": 100.0, "curve": "linear"},
            "motion": {"flick": {"standalone": true}}
        }
    });
    base.layers = vec![
        layer("sight", "开镜层", "left_trigger", gyro_override.clone()),
        layer("fire", "开火层", "right_trigger", json!({"gyro": {"acceleration": {"fast_multiplier": 2.0}}})),
    ];

    let mut off = base.clone();
    off.layers.clear();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let plain = drive_yaw(&off, -0.68, 75.);
    closed(plain[0], 2.25, 1e-3, "base curve output");
    // v3: activated yaw excludes the effective acceleration multiplier. At
    // 75 dps the base/layer curves both give gx=1.5, so the gain-on result is
    // plain * 1.3 / 1.5 = 1.95 counts (unaccelerated 75 dps * factor 1.3).
    let expected = plain[0] * 1.3 / 1.5;
    closed(expected, 1.95, 1e-3, "unaccelerated 75 dps * factor 1.3");

    for active in [vec![0usize], vec![1], vec![0, 1]] {
        let resolved = layers::resolve(&base, &active).unwrap();
        assert!(resolved.layers.is_empty());
        let g = resolved.gyro.motion.left_stick_opposite_gain;
        assert_eq!(g, gain(2.5), "active {active:?} inherits enabled/max_gain/threshold .5");
        assert_eq!(g.threshold, 0.5);
        closed(drive_yaw(&resolved, -0.68, 75.)[0], expected, 1e-3, &format!("fresh resolved layer {active:?}"));
    }

    let mut e = Engine::new(off.clone()).unwrap();
    push_left(&mut e, -0.68);
    gyro_sample(&mut e, 2, 0., 75.);
    gyro_sample(&mut e, 4, 0., 75.);
    closed(e.frame.mouse_delta[0], plain[0], 1e-4, "before switching: off baseline");
    let mut ms = 10u64;
    for active in [vec![0usize], vec![1], vec![0, 1]] {
        let resolved = layers::resolve(&base, &active).unwrap();
        e.apply_layer(resolved).unwrap();
        push_left(&mut e, -0.68);
        gyro_sample(&mut e, ms, 0., 75.);
        gyro_sample(&mut e, ms + 2, 0., 75.);
        closed(e.frame.mouse_delta[0], expected, 1e-3, &format!("after switching to layers {active:?}"));
        ms += 10;
    }
    let resolved_off = layers::resolve(&off, &[]).unwrap();
    e.apply_layer(resolved_off).unwrap();
    push_left(&mut e, -0.68);
    gyro_sample(&mut e, ms, 0., 75.);
    gyro_sample(&mut e, ms + 2, 0., 75.);
    closed(e.frame.mouse_delta[0], plain[0], 1e-4, "after switching back to gain off");
}

#[test]
fn active_left_curve_and_threshold_overrides_rebuild_the_cached_gain() {
    let mut base = profile();
    base.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let curve_settings = json!({"stick_curves": {"left": {"mode": "points", "points": [[0.0, 0.0], [0.5, 0.25], [1.0, 1.0]]}}});
    let threshold_settings = json!({"gyro": {"motion": {"left_stick_opposite_gain": {"threshold": 0.3}}}});
    base.layers = vec![
        layer("curve", "曲线层", "left_shoulder", curve_settings),
        layer("threshold", "阈值层", "right_shoulder", threshold_settings),
    ];
    let linear = profile(); // same flat linear baseline; gain disabled by default
    let curve_on = layers::resolve(&base, &[0]).unwrap();
    let g = curve_on.gyro.motion.left_stick_opposite_gain;
    assert_eq!(g.threshold, 0.5, "curve layer does not override threshold");
    assert_eq!(g.max_gain, 2.0);
    assert_eq!(curve_on.stick_curves.left.mode, StickCurveMode::Points);
    let mut curve_off = curve_on.clone();
    curve_off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let plain_base = drive_yaw(&linear, -0.68, 100.)[0];
    let curve_response = drive_yaw(&curve_on, -0.68, 100.)[0];
    closed(curve_response, plain_base * 1.1, 1e-2, "curve layer gives points shape k~1.1 instead of linear 1.2");
    assert!(curve_response < plain_base * 1.2);

    // Same Engine: linear first, then apply the curve layer. The cached left
    // shape must rebuild with pad_curves, matching a fresh Engine on the layer.
    let mut linear_on = profile();
    linear_on.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut e = Engine::new(linear_on).unwrap();
    push_left(&mut e, -0.68);
    gyro_sample(&mut e, 2, 0., 100.);
    gyro_sample(&mut e, 4, 0., 100.);
    closed(e.frame.mouse_delta[0], 2.4, 1e-3, "initial linear curve k=1.2");
    e.apply_layer(curve_on).unwrap();
    push_left(&mut e, -0.68);
    gyro_sample(&mut e, 10, 0., 100.);
    gyro_sample(&mut e, 12, 0., 100.);
    closed(e.frame.mouse_delta[0], curve_response, 1e-3, "after apply_layer the cached curve shape updated");

    // Explicit layer override of threshold 0.3: inherited curve stays linear,
    // raw .64 -> u=.55 -> s=(.55-.3)/.7=.3571429 -> k=1.3571429.
    let threshold_on = layers::resolve(&base, &[1]).unwrap();
    let g = threshold_on.gyro.motion.left_stick_opposite_gain;
    assert_eq!(g.threshold, 0.3);
    assert_eq!(g.max_gain, 2.0);
    assert_eq!(threshold_on.stick_curves.left.mode, StickCurveMode::Linear);
    let base_t = drive_yaw(&profile(), -0.64, 100.)[0];
    let got_t = drive_yaw(&threshold_on, -0.64, 100.)[0];
    let expected_k = 1.0 + (0.55 - 0.3) / (1.0 - 0.3);
    closed(got_t, base_t * expected_k, 1e-3, "threshold layer override starts at .3");
}

#[test]
fn direction_mode_override_in_a_layer_changes_the_gain_pin_with_the_actions() {
    // Base is eight-way: diagonal (-.36,-.36) triggers A and boosts via m=.509.
    // A layer overriding input to axis_threshold makes left pin .36: neither A
    // nor the boost fires for the same physical diagonal.
    let mut base = profile();
    base.gyro.motion.left_stick_opposite_gain = gain(2.0);
    base.input.lstick_directions = StickDirections::EightWay;
    base.input.lstick_overlap_degrees = Some(60.0);
    base.actions = vec![serde_json::from_value(json!({"name":"左移","input":"left_stick_left","output":"key:A","threshold":0.5,"trigger":"down","trigger_ms":250,"sustain":true})).unwrap()];
    base.layers = vec![layer("axis", "轴阈值层", "left_shoulder", json!({"input": {"lstick_directions": "axis_threshold"}}))];
    let (tx, ty) = (-0.36f32, -0.36f32);
    let m = (tx * tx + ty * ty).sqrt();
    let rs = DZ + (1.0 - DZ) * m;
    let (rx, ry) = (rs * tx / m, rs * ty / m);
    let resolved = layers::resolve(&base, &[0]).unwrap();
    assert_eq!(resolved.input.lstick_directions, StickDirections::AxisThreshold);
    let mut e = Engine::new(resolved).unwrap();
    push_left_xy(&mut e, rx, ry);
    assert!((e.input_value("left_stick_left") - 0.36).abs() < 2e-3, "layer override changed the pin to x projection");
    assert!(!e.frame.held.contains("key:A"), "action follows the layer-overridden direction mode too");
    gyro_sample(&mut e, 2, 0., 100.);
    gyro_sample(&mut e, 4, 0., 100.);
    closed(e.frame.mouse_delta[0], 2.0, 1e-3, "layer input override also removes the eight-way magnitude boost");
}

// ── flick stick: the boost stays on the gyro yaw half only ──────────────────

fn flick_profile() -> Profile {
    // A v1 enabled section with no threshold key loads as enabled=true,
    // max_gain=2.0, threshold=0.5. Flick is a fast right-stick flick to the rim.
    let legacy = format!(
        "{}
[gyro.motion.left_stick_opposite_gain]
enabled = true
max_gain = 2.0
",
        include_str!("../../../examples/gyro-mouse.toml")
    );
    let legacy_gain = parse_profile(&legacy).unwrap().gyro.motion.left_stick_opposite_gain;
    assert!(legacy_gain.enabled);
    assert_eq!(legacy_gain.max_gain, 2.0);
    assert_eq!(legacy_gain.threshold, 0.5);
    let mut p = profile();
    p.gyro.motion.left_stick_opposite_gain = legacy_gain;
    let f = &mut p.gyro.motion.flick;
    f.destination = FlickDestination::Follow;
    f.enabled = true;
    f.only = false;
    f.rotate_only = false;
    f.standalone = true;
    f.stick = Stick::Right;
    f.deadzone = 0.89;
    f.release_ratio = 0.9167;
    f.smooth_ms = 200.0;
    f.time_exponent = 0.0;
    f.disengage_ms = 0.0;
    f.forward_deadzone = 0.0;
    f.release_ease = 0.5;
    f.stabilise_ms = 40.0;
    f.suppress = Suppress::Full;
    f.stick_aim = false;
    f.aim_sensitivity = 1.0;
    f.max_dps = 180.0;
    f.vertical_ratio = 0.01;
    f.snap_mode = FlickSnap::None;
    p
}

struct FlickRun {
    gyro_x: Vec<f64>,
    flick_x: Vec<f64>,
}

/// Drive output ticks (10 ms) with a right-stick x schedule. Gyro events and the
/// flick mouse output are collected separately: `process(Gyro)` emits only the
/// gyro mouse delta from `JsmAim::sample`, then `advance_output` runs the output
/// tick whose `JsmAim::output` adds the flick mouse delta.
fn run_flick(p: &Profile, right_raw: &[f32], left_raw: f32, yaw_dps: f32) -> FlickRun {
    let mut e = Engine::new(p.clone()).unwrap();
    if left_raw != 0.0 {
        push_left(&mut e, left_raw);
    }
    let mut gyro_x = Vec::new();
    let mut flick_x = Vec::new();
    for (i, raw) in right_raw.iter().enumerate() {
        let ms = 10 * (i as u64 + 1);
        push_right_x(&mut e, ms - 5, *raw);
        if yaw_dps != 0.0 {
            gyro_sample(&mut e, ms - 1, 0., yaw_dps);
            gyro_x.push(e.frame.mouse_delta[0]);
        }
        let frame = e.advance_output(0.01, ms * 1_000_000);
        flick_x.push(frame.mouse_delta[0]);
    }
    FlickRun { gyro_x, flick_x }
}

fn sum(values: &[f64]) -> f64 {
    values.iter().sum()
}

#[test]
fn flick_output_is_identical_with_gain_on_or_off_while_gain_is_actively_triggered() {
    // Same physical inputs: left stick held left (raw -.8 -> processed -.75,
    // u=.75 > .5), fast right-stick flick to the rim on the first tick and held,
    // plus rightward physical yaw every tick (opposite the left stick, k=1.5).
    let live_like = flick_profile();
    let mut off = live_like.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let schedule = vec![1.0f32; 36];
    let on_run = run_flick(&live_like, &schedule, -0.8, 100.0);
    let off_run = run_flick(&off, &schedule, -0.8, 100.0);
    // Gain is genuinely active: the gyro mouse component is scaled by k=1.5.
    let gyro_on = sum(&on_run.gyro_x);
    let gyro_off = sum(&off_run.gyro_x);
    assert!(gyro_off > 0.1, "gyro must contribute with gain off: {gyro_off}");
    closed(gyro_on, gyro_off * 1.5, gyro_off.abs() * 2e-3 + 1e-6, "gain on scales only the gyro mouse component by 1.5");
    // Flick output is bit-for-bit the same series with gain on and off.
    assert_eq!(on_run.flick_x, off_run.flick_x, "gain must not change any flick output tick");
    let flick_on = sum(&on_run.flick_x);
    assert!(flick_on > 100.0, "fast rim flick must still turn the mouse with gain on: {flick_on}");
    // Control: left stick centred/gain off still produces the same flick.
    let neutral_on = run_flick(&live_like, &schedule, 0.0, 0.0);
    assert_eq!(neutral_on.flick_x, on_run.flick_x, "left stick state/gain must not alter flick output");
    assert_eq!(sum(&neutral_on.flick_x), flick_on);
}

// ── suppress_accel switch: exclude (default true) vs stack (false) ──────────

#[test]
fn suppress_accel_false_stacks_acceleration_and_gain_only_on_an_active_boost() {
    // Same acceleration as the v3 exclusion test: 50 dps = 1x, 100 dps = 2x,
    // linear; at 75 dps gx=1.5. Unaccelerated 75 dps * 2 ms * 10 = 1.5 counts;
    // the accelerated baseline is 1.5 * 1.5 = 2.25 counts.
    let mut excluded = profile();
    excluded.gyro.acceleration.fast_multiplier = 2.0;
    excluded.gyro.acceleration.start_dps = 50.0;
    excluded.gyro.acceleration.full_dps = 100.0;
    excluded.gyro.acceleration.curve = Curve::Linear;
    excluded.gyro.motion.left_stick_opposite_gain = gain(2.0); // suppress_accel = true
    let mut stacked = excluded.clone();
    stacked.gyro.motion.left_stick_opposite_gain.suppress_accel = false;
    let mut off = excluded.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    assert!(excluded.gyro.motion.left_stick_opposite_gain.suppress_accel);
    assert!(!stacked.gyro.motion.left_stick_opposite_gain.suppress_accel);

    let unaccelerated = 75. * 0.002 * 10.;
    closed(unaccelerated, 1.5, 1e-9, "unaccelerated 75 dps counts");
    let base = drive_yaw(&off, -0.68, 75.);
    closed(base[0], 2.25, 1e-3, "accelerated baseline 1.5 * gx 1.5");

    // Switch ON (default, v3): x = accelerated * factor / gx = base * 1.2/1.5.
    let excluded_out = drive_yaw(&excluded, -0.68, 75.);
    closed(excluded_out[0], 1.8, 1e-3, "true: unaccelerated 1.5 * factor 1.2");
    assert!(excluded_out[0] < base[0], "factor 1.2 < gx 1.5 so the ratio is not clamped");

    // Switch OFF: x = accelerated * factor = 2.25 * 1.2 = 2.7 counts
    // (= unaccelerated 1.5 * gx 1.5 * factor 1.2), i.e. stacking.
    let stacked_out = drive_yaw(&stacked, -0.68, 75.);
    closed(stacked_out[0], 2.7, 1e-3, "false: base 2.25 * factor 1.2 = 2.7 counts");
    closed(stacked_out[0], base[0] * 1.2, 1e-3, "false keeps the accelerated baseline underneath");
    closed(stacked_out[0], unaccelerated * 1.5 * 1.2, 1e-3, "false = unaccelerated base * gx 1.5 * factor 1.2");
    assert!(stacked_out[0] > base[0], "stacking raises the accelerated output further");
    closed(stacked_out[0] - excluded_out[0], 0.9, 1e-3, "2.7 vs 1.8 counts");

    // Full travel factor 2: true -> 3.0 counts, false -> 4.5 counts.
    closed(drive_yaw(&excluded, -1.0, 75.)[0], 3.0, 1e-3, "true full stick: 1.5 * 2");
    closed(drive_yaw(&stacked, -1.0, 75.)[0], 4.5, 1e-3, "false full stick: 2.25 * 2");

    // At 100 dps gx reaches fast_multiplier 1->2: accelerated baseline 4.0.
    let fast_base = drive_yaw(&off, -0.68, 100.);
    closed(fast_base[0], 4.0, 1e-3, "100 dps * gx 2 * 2 ms * 10");
    closed(drive_yaw(&excluded, -0.68, 100.)[0], 2.4, 1e-3, "true at gx 2: 2.0 unaccelerated * 1.2");
    closed(drive_yaw(&stacked, -0.68, 100.)[0], 4.8, 1e-3, "false at gx 2: 4.0 * 1.2");
    closed(drive_yaw(&stacked, -1.0, 100.)[0], 8.0, 1e-3, "false at gx 2, factor 2: 4.0 * 2");
    closed(drive_yaw(&excluded, -1.0, 100.)[0], 4.0, 1e-3, "true at gx 2, factor 2: 2.0 * 2");

    // Other turn direction is symmetric: stick right opposes a left turn.
    closed(drive_yaw(&stacked, 0.68, -75.)[0], -2.7, 1e-3, "false left turn stacks symmetrically");
    closed(drive_yaw(&excluded, 0.68, -75.)[0], -1.8, 1e-3, "true left turn excludes symmetrically");

    // With flat acceleration (fast_multiplier 1, gx=1) both switch values are
    // identical: factor alone already is the whole boost.
    let mut flat = profile();
    flat.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut flat_stacked = flat.clone();
    flat_stacked.gyro.motion.left_stick_opposite_gain.suppress_accel = false;
    let mut flat_off = flat.clone();
    flat_off.gyro.motion.left_stick_opposite_gain.enabled = false;
    closed(drive_yaw(&flat_off, -0.68, 75.)[0], 1.5, 1e-3, "flat acceleration baseline");
    let flat_true = drive_yaw(&flat, -0.68, 75.)[0];
    let flat_false = drive_yaw(&flat_stacked, -0.68, 75.)[0];
    closed(flat_true, 1.8, 1e-3, "flat gx 1 true = v2 result");
    assert_eq!(flat_true, flat_false, "gx 1 makes both switch values identical");
}

#[test]
fn only_an_active_opposing_boost_distinguishes_the_switch() {
    let mut on_true = profile();
    on_true.gyro.acceleration.fast_multiplier = 2.0;
    on_true.gyro.acceleration.start_dps = 50.0;
    on_true.gyro.acceleration.full_dps = 100.0;
    on_true.gyro.acceleration.curve = Curve::Linear;
    on_true.gyro.motion.left_stick_opposite_gain = gain(2.0);
    let mut on_false = on_true.clone();
    on_false.gyro.motion.left_stick_opposite_gain.suppress_accel = false;
    let mut off = on_true.clone();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;

    // Same direction, centred stick, below threshold, exactly at threshold,
    // the other turn direction with the stick agreeing, and zero yaw: neither
    // switch changes the accelerated baseline.
    let inactive = [
        (0.68, 75., "same direction: stick right, turning right"),
        (0.0, 75., "centred stick"),
        (-0.15, 75., "inside the deadzone"),
        (-0.59, 75., "below threshold (u < .5)"),
        (-0.60, 75., "exactly at threshold (u = .5)"),
        (-0.68, -75., "left turn with stick left: same direction"),
        (-1.0, -75., "left turn full left stick: same direction"),
        (-0.68, 0., "zero yaw"),
        (-1.0, 0., "zero yaw at full stick"),
    ];
    for (raw, yaw, what) in inactive {
        let t = drive_yaw(&on_true, raw, yaw);
        let f = drive_yaw(&on_false, raw, yaw);
        let o = drive_yaw(&off, raw, yaw);
        assert_eq!(t, f, "true/false must be identical: {what}");
        closed(t[0], o[0], 1e-9, &format!("stays at the baseline: {what}"));
        assert_eq!(t[1], o[1], "y is untouched: {what}");
    }

    // Pitch keeps its acceleration under both settings; only the activated x
    // differs (yaw 75 + pitch 40 -> gx 1.7, baseline x 2.55, y 1.36).
    let base = drive(&off, -0.68, 40., 75.);
    let with_true = drive(&on_true, -0.68, 40., 75.);
    let with_false = drive(&on_false, -0.68, 40., 75.);
    assert_eq!(with_true[1], base[1], "true: vertical pitch keeps acceleration bit-for-bit");
    assert_eq!(with_false[1], base[1], "false: vertical pitch keeps acceleration bit-for-bit");
    closed(with_true[0], base[0] * 1.2 / 1.7, 1e-3, "true excludes gx 1.7 from x");
    closed(with_false[0], base[0] * 1.2, 1e-3, "false stacks factor 1.2 on accelerated x");
    assert_ne!(with_true[0], with_false[0], "only the activated x differs");

    // Pitch-only and zero output stay identical for true, false and off.
    for (raw, pitch, yaw) in [(-0.68, 40., 0.), (-1.0, 60., 0.), (-1.0, 0., 0.)] {
        let t = drive(&on_true, raw, pitch, yaw);
        let f = drive(&on_false, raw, pitch, yaw);
        let o = drive(&off, raw, pitch, yaw);
        assert_eq!(t, f, "pitch-only/zero must not read the switch at raw {raw} pitch {pitch} yaw {yaw}");
        assert_eq!(t, o, "pitch-only/zero stays at the baseline at raw {raw} pitch {pitch} yaw {yaw}");
    }

    // Enabled but max_gain 1.0: factor is exactly 1 even above threshold and
    // opposing, so both switch values keep the accelerated baseline.
    let mut one_true = profile();
    one_true.gyro.acceleration.fast_multiplier = 2.0;
    one_true.gyro.acceleration.start_dps = 50.0;
    one_true.gyro.acceleration.full_dps = 100.0;
    one_true.gyro.acceleration.curve = Curve::Linear;
    one_true.gyro.motion.left_stick_opposite_gain = gain_with(1.0, true);
    let mut one_false = one_true.clone();
    one_false.gyro.motion.left_stick_opposite_gain.suppress_accel = false;
    let baseline = drive_yaw(&off, -0.68, 75.)[0];
    for (p, what) in [(&one_true, "max_gain 1.0 true"), (&one_false, "max_gain 1.0 false")] {
        closed(drive_yaw(p, -0.68, 75.)[0], baseline, 1e-9, &format!("factor == 1 keeps the accelerated rate: {what}"));
        closed(drive_yaw(p, -1.0, 75.)[0], baseline, 1e-9, &format!("factor == 1 at full stick keeps the accelerated rate: {what}"));
    }
}

#[test]
fn suppress_accel_is_inherited_through_layers_and_can_be_overridden_there() {
    let mut base = profile();
    base.gyro.acceleration.fast_multiplier = 2.0;
    base.gyro.acceleration.start_dps = 50.0;
    base.gyro.acceleration.full_dps = 100.0;
    base.gyro.acceleration.curve = Curve::Linear;
    base.gyro.motion.left_stick_opposite_gain = gain_with(2.5, true);
    // Layer 0 turns the switch off only; enabled/max_gain/threshold/curve accel
    // are inherited from the base. Layer 1 only overrides the threshold, so it
    // must inherit suppress_accel=true from the base.
    base.layers = vec![
        layer("stack", "叠加层", "left_shoulder", json!({"gyro": {"motion": {"left_stick_opposite_gain": {"suppress_accel": false}}}})),
        layer("threshold", "阈值层", "right_shoulder", json!({"gyro": {"motion": {"left_stick_opposite_gain": {"threshold": 0.3}}}})),
    ];

    // 75 dps with accel fast 2 / start 50 / full 100 -> gx 1.5, baseline 2.25.
    let mut off = base.clone();
    off.layers.clear();
    off.gyro.motion.left_stick_opposite_gain.enabled = false;
    let plain = drive_yaw(&off, -0.68, 75.)[0];
    closed(plain, 2.25, 1e-3, "accelerated layer baseline");

    let inherited = layers::resolve(&base, &[]).unwrap();
    let g = inherited.gyro.motion.left_stick_opposite_gain;
    assert_eq!(g, gain_with(2.5, true), "base keeps suppress_accel=true");
    closed(drive_yaw(&inherited, -0.68, 75.)[0], 2.25 * 1.3 / 1.5, 1e-3, "base: factor 1.3 excludes gx 1.5");

    let stacked = layers::resolve(&base, &[0]).unwrap();
    let g = stacked.gyro.motion.left_stick_opposite_gain;
    assert_eq!(g, gain_with(2.5, false), "layer 0 overrides only suppress_accel, other gain fields inherit");
    assert!(g.enabled);
    assert_eq!(g.max_gain, 2.5);
    assert_eq!(g.threshold, 0.5);
    assert_eq!(stacked.gyro.acceleration.fast_multiplier, 2.0, "acceleration still inherited");
    closed(drive_yaw(&stacked, -0.68, 75.)[0], 2.25 * 1.3, 1e-3, "layer 0 stacks: base 2.25 * factor 1.3 = 2.925");

    let threshold_only = layers::resolve(&base, &[1]).unwrap();
    let g = threshold_only.gyro.motion.left_stick_opposite_gain;
    assert!(g.suppress_accel, "layer 1 inherits suppress_accel=true from the base");
    assert_eq!(g.threshold, 0.3);
    assert!(g.enabled);
    assert_eq!(g.max_gain, 2.5);
    let factor_t = 1.0 + 1.5 * ((0.6 - 0.3) / 0.7);
    closed(drive_yaw(&threshold_only, -0.68, 75.)[0], 2.25 * factor_t / 1.5, 1e-3, "layer 1 inherits exclusion with its own threshold");

    let both = layers::resolve(&base, &[0, 1]).unwrap();
    let g = both.gyro.motion.left_stick_opposite_gain;
    assert!(!g.suppress_accel, "layer 0 turns exclusion off with both layers active");
    assert_eq!(g.threshold, 0.3, "layer 1 threshold applies with both layers active");
    closed(drive_yaw(&both, -0.68, 75.)[0], 2.25 * factor_t, 1e-3, "both layers: stacking with threshold .3");

    // Same Engine, hot-switched layers: the resolved switch takes effect via
    // apply_layer, and switching back re-enables exclusion.
    let mut e = Engine::new(base.clone()).unwrap();
    let mut ms = 2u64;
    let settle = |e: &mut Engine, ms: &mut u64| -> f64 {
        push_left(e, -0.68);
        gyro_sample(e, *ms, 0., 75.);
        gyro_sample(e, *ms + 2, 0., 75.);
        *ms += 10;
        e.frame.mouse_delta[0]
    };
    closed(settle(&mut e, &mut ms), 2.25 * 1.3 / 1.5, 1e-3, "engine base: exclusion (1.95)");
    e.apply_layer(stacked.clone()).unwrap();
    closed(settle(&mut e, &mut ms), 2.925, 1e-3, "after apply_layer(stack): stacking (2.925)");
    e.apply_layer(inherited.clone()).unwrap();
    closed(settle(&mut e, &mut ms), 1.95, 1e-3, "after apply_layer(base): exclusion again (1.95)");
    e.apply_layer(both.clone()).unwrap();
    closed(settle(&mut e, &mut ms), 2.25 * factor_t, 1e-3, "after apply_layer(both): stacking at threshold .3");
    let mut disabled = both.clone();
    disabled.gyro.motion.left_stick_opposite_gain.enabled = false;
    e.apply_layer(disabled).unwrap();
    closed(settle(&mut e, &mut ms), 2.25, 1e-3, "after apply_layer(disabled): accelerated baseline");
}
