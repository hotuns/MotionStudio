//! Studio configuration for the original FlexInput physical-source pipeline.
//! Use the graph evaluator’s source stage directly for the selected physical pad.
use crate::{
    engine::{node, GraphRunner},
    profile::{Profile, AXES},
};
use anyhow::{ensure, Result};
use flexinput_core::{BusMap, PinMapExt, SigMap, Signal};
use flexinput_engine::eval::{
    apply_trigger_range, preprocess_device_sources, JsmAnalogSettings, JsmTriggerMode, JsmTriggerStages, JSM_TRIGGER_REST,
};
use glam::Vec2;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;

pub(crate) const SOURCE: &str = "sdl:selected";
pub const RADIAL_BUCKETS: usize = flexinput_engine::eval::STICK_RADIAL_BUCKETS;
pub const TRIGGER_STAGE_PINS: [&str; 4] = [
    "left_trigger_soft",
    "left_trigger_full",
    "right_trigger_soft",
    "right_trigger_full",
];

#[derive(Serialize, Deserialize)]
#[serde(remote = "JsmTriggerMode", rename_all = "snake_case")]
enum TriggerModeDef {
    NoFull,
    NoSkip,
    NoSkipExclusive,
    MustSkip,
    MaySkip,
    MustSkipR,
    MaySkipR,
    Pad(usize),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TriggerStagesConfig {
    #[serde(with = "TriggerModeDef")]
    pub left_mode: JsmTriggerMode,
    #[serde(with = "TriggerModeDef")]
    pub right_mode: JsmTriggerMode,
    pub soft_threshold: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_soft_threshold: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub right_soft_threshold: Option<f32>,
    pub skip_delay_ms: f32,
}

impl Default for TriggerStagesConfig {
    fn default() -> Self {
        Self {
            left_mode: JsmTriggerMode::NoSkip,
            right_mode: JsmTriggerMode::NoSkip,
            soft_threshold: 0.25,
            left_soft_threshold: None,
            right_soft_threshold: None,
            skip_delay_ms: 150.,
        }
    }
}

impl TriggerStagesConfig {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.left_mode.pad_side().is_none() && self.right_mode.pad_side().is_none(),
            "双段扳机模式不支持改变虚拟扳机的输出方向"
        );
        ensure!(
            [Some(self.soft_threshold), self.left_soft_threshold, self.right_soft_threshold]
                .into_iter().flatten().all(|v| v == -1. || (0.0..1.0).contains(&v)),
            "轻拉阈值必须在 0–1 之间（不含 1），或为 -1 表示随扳机移动触发"
        );
        ensure!(
            (0.0..=5000.).contains(&self.skip_delay_ms),
            "快速全拉时间窗必须在 0–5000 毫秒之间"
        );
        Ok(())
    }

    pub fn thresholds(&self) -> [f32; 2] {
        [self.left_soft_threshold, self.right_soft_threshold].map(|v| v.unwrap_or(self.soft_threshold))
    }

    fn native_settings(&self) -> [JsmAnalogSettings; 2] {
        self.thresholds().map(|threshold| JsmAnalogSettings {
            zl: self.left_mode,
            zr: self.right_mode,
            threshold,
            skip_delay: self.skip_delay_ms / 1000.,
            ..Default::default()
        })
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StickDirections {
    #[default]
    AxisThreshold,
    EightWay,
}

impl StickDirections {
    pub(crate) fn values(self, value: Vec2, overlap_degrees: Option<f32>) -> [f32; 4] {
        match self {
            Self::AxisThreshold => [-value.x, value.x, value.y, -value.y].map(|v| v.max(0.)),
            Self::EightWay => {
                let magnitude = value.length().min(1.);
                let active = if let Some(degrees) = overlap_degrees {
                    let ratio = if degrees == 0. {
                        1.
                    } else {
                        ((90. - degrees) * 0.5).to_radians().tan()
                    };
                    flexinput_engine::eval::jsm_stick_directions_with_ratio(value.x, value.y, ratio)
                } else {
                    flexinput_engine::eval::jsm_stick_directions(value.x, value.y)
                };
                active.map(|active| {
                    if active {
                        magnitude
                    } else {
                        0.
                    }
                })
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct InputConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deadzone_left: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deadzone_right: Option<f32>,
    pub lstick_deadzone_square: f32,
    pub rstick_deadzone_square: f32,
    pub lstick_directions: StickDirections,
    pub rstick_directions: StickDirections,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lstick_overlap_degrees: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rstick_overlap_degrees: Option<f32>,
    pub lstick_center: [f32; 2],
    pub rstick_center: [f32; 2],
    pub lstick_radial: Vec<f32>,
    pub rstick_radial: Vec<f32>,
    pub ltrig_min: f32,
    pub ltrig_max: f32,
    pub rtrig_min: f32,
    pub rtrig_max: f32,
    pub digital_triggers: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ltrig_digital: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtrig_digital: Option<bool>,
    pub ltrig_digital_threshold: f32,
    pub rtrig_digital_threshold: f32,
    pub trig_hysteresis: f32,
    pub trig_debounce_ms: f32,
}
impl Default for InputConfig {
    fn default() -> Self {
        use flexinput_core::automap::*;
        Self {
            deadzone_left: None,
            deadzone_right: None,
            lstick_deadzone_square: 0.,
            rstick_deadzone_square: 0.,
            lstick_directions: StickDirections::default(),
            rstick_directions: StickDirections::default(),
            lstick_overlap_degrees: None,
            rstick_overlap_degrees: None,
            lstick_center: [0.; 2],
            rstick_center: [0.; 2],
            lstick_radial: vec![1.; RADIAL_BUCKETS],
            rstick_radial: vec![1.; RADIAL_BUCKETS],
            ltrig_min: 0.,
            ltrig_max: 1.,
            rtrig_min: 0.,
            rtrig_max: 1.,
            digital_triggers: false,
            ltrig_digital: None,
            rtrig_digital: None,
            ltrig_digital_threshold: TRIGGER_DIGITAL_THRESHOLD,
            rtrig_digital_threshold: TRIGGER_DIGITAL_THRESHOLD,
            trig_hysteresis: TRIGGER_HYSTERESIS,
            trig_debounce_ms: TRIGGER_DEBOUNCE_MS,
        }
    }
}
impl InputConfig {
    pub fn square(&self, left: bool) -> f32 {
        if left { self.lstick_deadzone_square } else { self.rstick_deadzone_square }
    }

    pub fn validate(&self) -> Result<()> {
        for square in [self.lstick_deadzone_square, self.rstick_deadzone_square] {
            ensure!((0.0..=1.).contains(&square), "摇杆死区形状必须在 0% 到 100% 之间。");
        }
        for value in [self.lstick_overlap_degrees, self.rstick_overlap_degrees]
            .into_iter()
            .flatten()
        {
            ensure!(
                value.is_finite() && (0.0..=90.0).contains(&value),
                "摇杆斜向重叠角度必须在 0–90 度之间"
            );
        }
        for value in [self.deadzone_left, self.deadzone_right]
            .into_iter()
            .flatten()
        {
            ensure!(
                value.is_finite() && (0.0..0.95).contains(&value),
                "摇杆输入死区必须在 0–0.95 之间（不含 0.95）"
            );
        }
        ensure!(
            self.lstick_center
                .iter()
                .chain(&self.rstick_center)
                .all(|v| v.is_finite() && v.abs() <= 1.),
            "摇杆中心偏移必须为 -1–1 的有限数值"
        );
        for radial in [&self.lstick_radial, &self.rstick_radial] {
            ensure!(
                radial.len() == RADIAL_BUCKETS
                    && radial
                        .iter()
                        .all(|v| v.is_finite() && (0.05..=20.).contains(v)),
                "摇杆圆周校准需要 72 个 0.05–20 的有限倍率"
            );
        }
        for (min, max) in [
            (self.ltrig_min, self.ltrig_max),
            (self.rtrig_min, self.rtrig_max),
        ] {
            ensure!(
                min.is_finite() && max.is_finite() && min >= 0. && max <= 1. && max - min >= 0.01,
                "扳机校准范围必须在 0–1 之内，最大值需至少高出最小值 0.01"
            );
        }
        ensure!(
            [self.ltrig_digital_threshold, self.rtrig_digital_threshold]
                .iter()
                .all(|v| v.is_finite() && (0.0..=1.).contains(v)),
            "扳机数字阈值必须在 0–1 之间"
        );
        ensure!(
            self.trig_hysteresis.is_finite() && (0.0..=0.5).contains(&self.trig_hysteresis),
            "扳机回差必须在 0–0.5 之间"
        );
        ensure!(
            self.trig_debounce_ms.is_finite()
                && (flexinput_core::automap::TRIGGER_DEBOUNCE_MS..=5000.)
                    .contains(&self.trig_debounce_ms),
            "扳机松开防抖时间必须在 4–5000 毫秒之间"
        );
        Ok(())
    }
    /// Missing side overrides retain old files: a legacy mouse deadzone moves
    /// to its selected stick's physical source; all consumers then share it.
    pub fn deadzone(&self, profile: &Profile, left: bool) -> f32 {
        (if left {
            self.deadzone_left
        } else {
            self.deadzone_right
        })
        .unwrap_or_else(|| {
            if profile.stick_mouse.enabled && (profile.stick_mouse.stick == "left") == left {
                profile.stick_mouse.deadzone
            } else {
                profile.stick_deadzone
            }
        })
    }
    pub fn parameters(&self, profile: &Profile) -> HashMap<String, serde_json::Value> {
        let value = serde_json::to_value(self).expect("serializable physical input configuration");
        let mut params: HashMap<_, _> = value
            .as_object()
            .expect("input configuration object")
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        params.remove("deadzone_left");
        params.remove("deadzone_right");
        params.remove("lstick_overlap_degrees");
        params.remove("rstick_overlap_degrees");
        params.insert("deadzone".into(), json!(self.deadzone(profile, true)));
        params.insert("deadzone_r".into(), json!(self.deadzone(profile, false)));
        params.insert(
            "stick_rebound_enabled".into(),
            json!(profile.stick_rebound_ms.is_some()),
        );
        if let Some(ms) = profile.stick_rebound_ms {
            params.insert("stick_rebound_ms".into(), json!(ms));
        }
        params
    }
}

pub(crate) struct NativeInput {
    deadzones: [crate::stick_curves::DeadzoneShape; 2],
    runner: GraphRunner,
    pub signals: BusMap,
    trigger_ranges: [(f32, f32); 2],
    trigger_settings: [JsmAnalogSettings; 2],
    trigger_stages: JsmTriggerStages,
    trigger_blocked: [bool; 2],
}
impl NativeInput {
    /// Only the selected stick's calibrated vector feeds the JSM gesture.
    /// Direction buttons and trigger stages are evaluated separately.
    pub(crate) fn stick_transform_changed(old: &Profile, new: &Profile, left: bool) -> bool {
        let (a, b) = (&old.input, &new.input);
        let dz = a.deadzone(old, left);
        old.stick_rebound_ms != new.stick_rebound_ms
            || dz != b.deadzone(new, left)
            || (dz > 0. && a.square(left) != b.square(left))
            || if left {
                a.lstick_center != b.lstick_center || a.lstick_radial != b.lstick_radial
            } else {
                a.rstick_center != b.rstick_center || a.rstick_radial != b.rstick_radial
            }
    }

    fn deadzones(profile: &Profile) -> [crate::stick_curves::DeadzoneShape; 2] {
        [true, false].map(|left| crate::stick_curves::DeadzoneShape::new(
            profile.input.deadzone(profile, left), profile.input.square(left),
        ))
    }
    fn trigger_ranges(profile: &Profile) -> [(f32, f32); 2] {
        let input = &profile.input;
        [
            (input.ltrig_min, input.ltrig_max),
            (input.rtrig_min, input.rtrig_max),
        ]
    }

    fn graph(profile: &Profile) -> flexinput_engine::ProcessingGraph {
        let mut source = node(0, "device.source", 0);
        source.device_id = Some(SOURCE.into());
        source.params = profile.input.parameters(profile);
        flexinput_engine::ProcessingGraph::new(vec![source])
    }
    pub fn new(profile: &Profile) -> Self {
        Self {
            deadzones: Self::deadzones(profile),
            runner: GraphRunner::new(Self::graph(profile).nodes),
            signals: BusMap::default(),
            trigger_ranges: Self::trigger_ranges(profile),
            trigger_settings: profile.trigger_stages.native_settings(),
            trigger_stages: JsmTriggerStages::default(),
            trigger_blocked: [false; 2],
        }
    }
    pub fn configure(&mut self, profile: &Profile) {
        self.deadzones = Self::deadzones(profile);
        self.runner.graph = Self::graph(profile);
        self.runner.result.same_input = false;
        self.trigger_ranges = Self::trigger_ranges(profile);
        self.trigger_settings = profile.trigger_stages.native_settings();
    }
    pub fn reset(&mut self) {
        self.runner.state.clear();
        self.signals.clear();
        self.runner.result.same_input = false;
        self.trigger_stages = JsmTriggerStages::default();
        self.trigger_blocked = [false; 2];
    }
    pub fn invalidate_input(&mut self) {
        self.runner.result.same_input = false;
    }
    pub fn tick(&mut self, raw: &SigMap, dt: f32, snapshot: bool) {
        if snapshot {
            self.runner.state.clear();
            self.invalidate_input();
        }
        // The old graph only wired each source pin back to itself. Keep the
        // native cache, trigger hysteresis, rebound and trackpad processing,
        // without building a second graph bus for every physical report.
        preprocess_device_sources(
            &self.runner.graph,
            &mut self.runner.state,
            raw,
            dt,
            &mut self.runner.result,
            &mut self.signals,
        );
        self.runner.result.same_input = true;
        // Read the calibrated travel before the optional digital snap for
        // virtual output. A snapped 0/1 value cannot describe two stages.
        let mut positions = ["left_trigger", "right_trigger"].map(|pin| {
            raw.get_pin(SOURCE, pin)
                .map_or(0., |value| value.as_float())
        });
        if snapshot {
            self.trigger_stages = JsmTriggerStages::default();
        }
        for (side, position) in positions.iter_mut().enumerate() {
            *position = apply_trigger_range(*position, self.trigger_ranges[side]);
            if snapshot || *position <= JSM_TRIGGER_REST {
                self.trigger_blocked[side] = *position > JSM_TRIGGER_REST;
            }
            if self.trigger_blocked[side] {
                *position = 0.;
            }
        }
        let stages = self
            .trigger_stages
            .tick_sides(self.trigger_settings.each_ref(), dt, positions);
        for (pin, down) in TRIGGER_STAGE_PINS
            .into_iter()
            .zip(stages.into_iter().flatten())
        {
            self.signals.set_pin(SOURCE, pin, Signal::Bool(down));
        }
        // Both forms come from the native calibrated Vec2. Every Studio reader
        // sees its radial correction, rather than mixing raw scalar axes in.
        for (i, stick) in ["left_stick", "right_stick"].into_iter().enumerate() {
            let original = self.stick(stick);
            let value = self.deadzones[i].apply(original);
            if original != value {
                self.signals.set_pin(SOURCE, stick, Signal::Vec2(value));
            }
            self.signals.set_pin(SOURCE, AXES[2 * i], Signal::Float(value.x));
            self.signals.set_pin(SOURCE, AXES[2 * i + 1], Signal::Float(value.y));
        }
    }
    pub fn stick(&self, pin: &str) -> Vec2 {
        match self.signals.get_pin(SOURCE, pin) {
            Some(Signal::Vec2(v)) => *v,
            _ => Vec2::ZERO,
        }
    }
}
