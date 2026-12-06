//! Physical thumb tuning and analog gamepad response curves.
use crate::{
    engine::{axis_from_i16, axis_to_i16, PadState},
    motion_config::points,
    profile::Profile,
};
use anyhow::{ensure, Result};
use flexinput_core::Signal;
use flexinput_engine::eval::eval_pure;
use glam::Vec2;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::OnceLock};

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
}

impl Default for Tuning {
    fn default() -> Self {
        Self {
            sensitivity: 1.,
            vertical_ratio: 1.,
            preserve_max: false,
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

struct NativeCurve {
    tuning: Tuning,
    params: HashMap<String, Value>,
    last: Option<([i16; 2], [i16; 2])>,
}

impl NativeCurve {
    fn new(c: &Response) -> Option<Self> {
        static PRESETS: OnceLock<Value> = OnceLock::new();
        let table = match c.mode {
            Mode::Linear if c.tuning == Tuning::default() => return None,
            Mode::Linear => Value::Null,
            Mode::Points => json!(c.points),
            Mode::Bezier => json!(crate::bezier::table(&c.bezier)),
            mode => {
                let presets = PRESETS.get_or_init(|| {
                    serde_json::from_str(include_str!("../../../src/stick-curve-presets.json"))
                        .expect("built-in stick curves")
                });
                presets[json!(mode).as_str().unwrap()].clone()
            }
        };
        Some(Self {
            tuning: c.tuning,
            params: if table.is_null() {
                HashMap::new()
            } else {
                HashMap::from([("points".into(), table)])
            },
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
        let shaped = if self.params.is_empty() {
            v
        } else if let Some(Signal::Vec2(out)) = eval_pure(
            "module.vec_response_curve",
            0,
            &[Some(Signal::Vec2(v))],
            &self.params,
            1,
        ) {
            out
        } else {
            v
        };
        let out = self.tuning.apply(shaped);
        let output = [axis_to_i16(out.x), axis_to_i16(out.y)];
        self.last = Some((input, output));
        [*x, *y] = output;
    }
}

pub(crate) struct PadCurves {
    left: Option<NativeCurve>,
    right: Option<NativeCurve>,
}

impl PadCurves {
    pub fn right_changed(&self, next: &Self) -> bool {
        self.right.as_ref().map(|c| (&c.params, c.tuning))
            != next.right.as_ref().map(|c| (&c.params, c.tuning))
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
