//! Physical thumb response for analog gamepad bindings only.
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

impl StickCurves {
    pub fn validate(&self) -> Result<()> {
        for c in [&self.left, &self.right] {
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
    params: HashMap<String, Value>,
    last: Option<([i16; 2], [i16; 2])>,
}

impl NativeCurve {
    fn new(c: &Response) -> Option<Self> {
        static PRESETS: OnceLock<Value> = OnceLock::new();
        let table = match c.mode {
            Mode::Linear => return None,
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
            params: HashMap::from([("points".into(), table)]),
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
        if let Some(Signal::Vec2(out)) = eval_pure(
            "module.vec_response_curve",
            0,
            &[Some(Signal::Vec2(v))],
            &self.params,
            1,
        ) {
            let output = [axis_to_i16(out.x), axis_to_i16(out.y)];
            self.last = Some((input, output));
            [*x, *y] = output;
        }
    }
}

pub(crate) struct PadCurves {
    left: Option<NativeCurve>,
    right: Option<NativeCurve>,
}

impl PadCurves {
    pub fn right_changed(&self, next: &Self) -> bool {
        self.right.as_ref().map(|c| &c.params) != next.right.as_ref().map(|c| &c.params)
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
