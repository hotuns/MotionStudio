//! Physical thumb tuning and analog gamepad response curves.
use crate::{
    engine::{axis_from_i16, axis_to_i16, PadState},
    motion_config::points,
    profile::Profile,
};
use anyhow::{ensure, Result};
use flexinput_core::area::{AreaLayout, BorderRef};
use flexinput_engine::eval::VectorResponseCurve;
use glam::Vec2;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::OnceLock};

/// Use FlexInput's rounded-corner ring for both input cutoffs and output limits.
/// Allocate the layout only when a shape is configured, never on the sample path.
pub(crate) struct Boundary(AreaLayout);

impl Boundary {
    fn new(square: f32) -> Self {
        let mut layout = AreaLayout::circle_rings(0.5);
        let edge = &mut layout.edges[0];
        edge.pos = 1.;
        edge.corners = true;
        edge.square = square.clamp(0., 1.);
        Self(layout)
    }

    fn radius(&self, v: Vec2, length: f32) -> f32 {
        // The native gauge is homogeneous. Evaluate it in Cartesian space
        // to avoid converting to an angle and back on every input sample.
        let gauge = self.0.border_coord_of(BorderRef::Edge(0), v.x, v.y);
        if gauge > 0. { length / gauge } else { 1. }
    }

    fn output(&self, v: Vec2) -> Vec2 {
        if self.0.edges[0].square == 0. {
            return v.clamp_length_max(1.);
        }
        let length = v.length();
        v * (self.radius(v, length) / length.max(1.))
    }
}

pub(crate) struct DeadzoneShape {
    ring: Option<Boundary>,
    dz: f32,
}

impl DeadzoneShape {
    pub(crate) fn new(dz: f32, square: f32) -> Self {
        Self { dz, ring: (dz > 0. && square > 0.).then(|| Boundary::new(square)) }
    }

    /// The native source already removed the circular deadzone. Remove only
    /// the extra travel at this angle, leaving the unit edge and heading fixed.
    pub(crate) fn apply(&self, active: Vec2) -> Vec2 {
        let Some(ring) = &self.ring else { return active };
        let len = active.length();
        if len == 0. { return active; }
        // Keep at least 1% travel even at a corner of a very large deadzone.
        let limit = (self.dz * ring.radius(active, len)).min(0.99);
        let extra = (limit - self.dz).max(0.);
        let remaining = len * (1. - self.dz) - extra;
        if remaining <= 0. { Vec2::ZERO } else {
            active * (remaining / (len * (1. - self.dz - extra)))
        }
    }
}

/// The editor interpolates its region contours using the same directional
/// radii as the live source. This table is only requested on shape changes.
pub fn preview_stick_radii(square: f32) -> Vec<f32> {
    let ring = Boundary::new(square);
    (0..128).map(|i| ring.0.edge_radius_at(0, i as f32 / 128.)).collect()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Linear,
    Slow,
    Fast,
    #[serde(rename = "s_curve")]
    SCurve,
    Points,
    Bezier,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Response {
    pub tuning: Tuning,
    pub mode: Mode,
    pub points: Vec<[f32; 2]>,
    pub bezier: Vec<[f32; 2]>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct StickCurves {
    pub left: Response,
    pub right: Response,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Tuning {
    pub sensitivity: f32,
    pub vertical_ratio: f32,
    pub preserve_max: bool,
    // None preserves the original profile, including input outside the unit circle.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_square: Option<f32>,
}

impl Default for Tuning {
    fn default() -> Self {
        Self {
            sensitivity: 1.,
            vertical_ratio: 1.,
            preserve_max: false,
            output_square: None,
        }
    }
}

impl Tuning {
    pub(crate) fn apply(self, v: Vec2) -> Vec2 {
        if self.sensitivity == 1. && self.vertical_ratio == 1. {
            return v;
        }
        let scaled = v * Vec2::new(self.sensitivity, self.sensitivity * self.vertical_ratio);
        if !self.preserve_max {
            return scaled.clamp_length_max(1.);
        }
        let radius = v.length();
        if radius < f32::EPSILON {
            return Vec2::ZERO;
        }
        // Keep the tuned direction and anchor the outer edge, including diagonals.
        let gain = scaled.length() / radius;
        let knee = 0.5 / gain.max(1.);
        let points = [[0., 0.], [knee, knee * gain], [1., 1.]];
        scaled.normalize_or_zero() * flexinput_engine::eval::sample_curve(&points, radius, &[])
    }
}

impl StickCurves {
    pub(crate) fn tuning(&self, left: bool) -> Tuning {
        if left {
            self.left.tuning
        } else {
            self.right.tuning
        }
    }

    pub fn validate(&self) -> Result<()> {
        for c in [&self.left, &self.right] {
            if let Some(amount) = c.tuning.output_square {
                ensure!((0.0..=1.).contains(&amount), "摇杆输出边界必须在 0% 到 100% 之间。");
            }
            ensure!(
                (0.1..=2.).contains(&c.tuning.sensitivity)
                    && (0.1..=2.).contains(&c.tuning.vertical_ratio),
                "摇杆灵敏度和垂直比例必须在 10% 到 200% 之间。"
            );
            if c.mode == Mode::Points || !c.points.is_empty() {
                points("摇杆响应曲线", &c.points, 1., 1.)?;
                ensure!(
                    c.points.first() == Some(&[0., 0.]) && c.points.last() == Some(&[1., 1.]),
                    "分段曲线的起点和终点必须分别是 (0%, 0%) 和 (100%, 100%)。"
                );
            }
            if c.mode == Mode::Bezier || !c.bezier.is_empty() {
                crate::bezier::Domain::StickMouse.validate(&c.bezier)?;
            }
        }
        Ok(())
    }
}

/// The shape table of a stick response (mode presets, points or Bezier), before
/// tuning or output-square shaping. `Linear` has no table: it is the identity.
fn shape_table(c: &Response) -> Option<Value> {
    static PRESETS: OnceLock<Value> = OnceLock::new();
    match c.mode {
        Mode::Linear => None,
        Mode::Points => Some(json!(c.points)),
        Mode::Bezier => Some(json!(crate::bezier::table(&c.bezier))),
        mode => {
            let presets = PRESETS.get_or_init(|| {
                serde_json::from_str(include_str!("../../../src/stick-curve-presets.json"))
                    .expect("built-in stick curves")
            });
            Some(presets[json!(mode).as_str().unwrap()].clone())
        }
    }
}

fn shape_curve(c: &Response) -> Option<VectorResponseCurve> {
    shape_table(c).map(|table| {
        VectorResponseCurve::from_params(&HashMap::from([("points".into(), table)]))
    })
}

/// Read-only scalar view of a left stick response shape for another consumer
/// (the counter-steer gain). It deliberately uses only [`shape_table`] /
/// [`VectorResponseCurve`] and ignores `tuning` (sensitivity, vertical ratio,
/// preserve-max and output square), which belongs to virtual-pad output. The
/// result is normalized so the shape always runs 0→1 and full travel reaches 1.
pub(crate) struct CurveShape {
    curve: Option<VectorResponseCurve>,
    full: f32,
}

impl CurveShape {
    pub(crate) fn new(c: &Response) -> Self {
        let curve = shape_curve(c);
        let full = curve
            .as_ref()
            .map(|curve| curve.apply(Vec2::new(1., 0.)).x)
            .filter(|value| value.is_finite() && *value > f32::EPSILON)
            .unwrap_or(1.);
        Self { curve, full }
    }

    /// Shape output magnitude for `input` in 0..=1, clamped to 0..=1. Linear
    /// (or a shape whose full-scale output is degenerate) returns the identity.
    pub(crate) fn eval(&self, input: f32) -> f32 {
        let s = if input.is_finite() { input.clamp(0., 1.) } else { 0. };
        let Some(curve) = &self.curve else { return s; };
        let raw = curve.apply(Vec2::new(s, 0.)).x;
        if !raw.is_finite() {
            return s;
        }
        (raw / self.full).clamp(0., 1.)
    }
}

struct NativeCurve {
    tuning: Tuning,
    boundary: Option<Boundary>,
    curve: Option<VectorResponseCurve>,
    last: Option<([i16; 2], [i16; 2])>,
}

impl NativeCurve {
    fn new(c: &Response) -> Option<Self> {
        if c.mode == Mode::Linear && c.tuning == Tuning::default() {
            return None;
        }
        Some(Self {
            tuning: c.tuning,
            boundary: c.tuning.output_square.map(Boundary::new),
            curve: shape_curve(c),
            last: None,
        })
    }

    fn apply(&mut self, x: &mut i16, y: &mut i16) {
        // Pad composition also runs on IMU samples. Reuse the answer until the
        // physical vector changes, always reading the original unshaped axes.
        let input = [*x, *y];
        if let Some((key, output)) = self.last {
            if input == key {
                [*x, *y] = output;
                return;
            }
        }
        let v = Vec2::new(axis_from_i16(*x), axis_from_i16(*y));
        let shaped = self.curve.as_ref().map_or(v, |curve| curve.apply(v));
        let out = self.tuning.apply(shaped);
        let out = self.boundary.as_ref().map_or(out, |b| b.output(out));
        let output = [axis_to_i16(out.x), axis_to_i16(out.y)];
        self.last = Some((input, output));
        [*x, *y] = output;
    }
}

pub(crate) fn preview_output(response: &Response, active: Vec2) -> [f32; 2] {
    let (mut x, mut y) = (axis_to_i16(active.x), axis_to_i16(active.y));
    if let Some(mut curve) = NativeCurve::new(response) {
        curve.apply(&mut x, &mut y);
    }
    [axis_from_i16(x), -axis_from_i16(y)]
}

pub(crate) struct PadCurves {
    left: Option<NativeCurve>,
    right: Option<NativeCurve>,
}

impl PadCurves {
    pub fn right_changed(&self, next: &Self) -> bool {
        self.right.as_ref().map(|c| (&c.curve, c.tuning))
            != next.right.as_ref().map(|c| (&c.curve, c.tuning))
    }

    pub fn new(profile: &Profile) -> Self {
        // Analog destinations have exactly one source. Follow that source
        // even for swapped sticks, or one thumb mapped to both destinations.
        let mut curves = Self {
            left: None,
            right: None,
        };
        for binding in profile.gamepad_bindings.iter().flatten() {
            let response = match binding.input.trim() {
                "left_stick" => &profile.stick_curves.left,
                "right_stick" => &profile.stick_curves.right,
                _ => continue,
            };
            match binding.output.as_str() {
                "left_stick" => curves.left = NativeCurve::new(response),
                "right_stick" => curves.right = NativeCurve::new(response),
                _ => {}
            }
        }
        curves
    }

    pub fn apply(&mut self, pad: &mut PadState) {
        if let Some(curve) = &mut self.left {
            curve.apply(&mut pad.left_x, &mut pad.left_y);
        }
        if let Some(curve) = &mut self.right {
            curve.apply(&mut pad.right_x, &mut pad.right_y);
        }
    }
}

#[cfg(test)]
mod curve_shape_tests {
    use super::*;

    #[test]
    fn linear_shape_is_identity_and_has_endpoints() {
        let shape = CurveShape::new(&Response::default());
        for s in [0., 0.05, 0.2, 0.5, 0.75, 1.] {
            assert!((shape.eval(s) - s).abs() < 1e-6, "s={s}");
        }
    }

    #[test]
    fn points_shape_is_shared_normalized_and_ignores_tuning() {
        let points = vec![[0., 0.], [0.5, 0.25], [1., 1.]];
        let plain = CurveShape::new(&Response { mode: Mode::Points, points: points.clone(), ..Default::default() });
        assert_eq!(plain.eval(0.), 0.);
        assert_eq!(plain.eval(1.), 1.);
        assert!(plain.eval(0.5) < 0.5, "slow low-end shape should sit below linear: {}", plain.eval(0.5));
        assert!((plain.eval(0.5) - 0.25).abs() < 0.02, "at the control point: {}", plain.eval(0.5));
        let tuned = CurveShape::new(&Response {
            mode: Mode::Points,
            points,
            tuning: Tuning { sensitivity: 1.8, vertical_ratio: 0.3, preserve_max: true, output_square: Some(0.4) },
            ..Default::default()
        });
        for s in [0., 0.1, 0.25, 0.5, 0.75, 0.9, 1.] {
            assert_eq!(plain.eval(s), tuned.eval(s), "tuning must not change the boost shape at s={s}");
        }
    }

    #[test]
    fn builtin_presets_have_normalised_endpoints_and_non_linear_midrange() {
        for mode in [Mode::Slow, Mode::Fast, Mode::SCurve] {
            let shape = CurveShape::new(&Response { mode, ..Default::default() });
            assert_eq!(shape.eval(0.), 0., "{mode:?} start");
            assert_eq!(shape.eval(1.), 1., "{mode:?} end");
            let deviation = (1..20).map(|i| { let s = i as f32 / 20.; (shape.eval(s) - s).abs() }).fold(0.0f32, f32::max);
            assert!(deviation > 0.01, "{mode:?} should differ from linear somewhere: {deviation}");
            let mut previous = 0.;
            for i in 0..=20 {
                let value = shape.eval(i as f32 / 20.);
                assert!(value + 1e-6 >= previous, "{mode:?} non-monotonic at {i}: {value} < {previous}");
                previous = value;
            }
        }
    }

    #[test]
    fn bezier_shape_has_endpoints_and_differs_from_linear() {
        let shape = CurveShape::new(&Response { mode: Mode::Bezier, bezier: vec![[0., 0.], [0.1, 0.35], [0.7, 0.8], [1., 1.]], ..Default::default() });
        assert_eq!(shape.eval(0.), 0.);
        assert_eq!(shape.eval(1.), 1.);
        let deviation = (1..20).map(|i| { let s = i as f32 / 20.; (shape.eval(s) - s).abs() }).fold(0.0f32, f32::max);
        assert!(deviation > 1e-3, "bezier should differ from linear somewhere: {deviation}");
    }

    #[test]
    fn non_unit_full_scale_is_safely_normalised_and_nan_is_safe() {
        // Bypassing profile validation on purpose: a shape table that tops out
        // below 1 still maps its own full scale to 1.
        let shape = CurveShape::new(&Response { mode: Mode::Points, points: vec![[0., 0.], [0.5, 0.4], [1., 0.8]], ..Default::default() });
        assert_eq!(shape.eval(0.), 0.);
        assert_eq!(shape.eval(1.), 1.);
        assert!(shape.eval(0.5) > 0. && shape.eval(0.5) < 1.);
        assert_eq!(shape.eval(f32::NAN), 0.);
        assert_eq!(shape.eval(2.0), 1.);
        assert_eq!(shape.eval(-1.0), 0.);
    }
}
