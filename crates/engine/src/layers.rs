//! Layers merge bounded configuration patches over one physical session.
use crate::profile::{Action, Profile};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Layer {
    pub id: String,
    pub name: String,
    /// '+' requires all terms, '|' accepts any. Terms are physical inputs
    /// or action:<stable base action id>. Legacy chord strings stay valid.
    pub input: String,
    #[serde(default)]
    pub activation_mode: LayerMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_input: Option<String>,
    #[serde(default = "default_threshold")]
    pub activation_threshold: f32,
    #[serde(default = "default_hysteresis")]
    pub activation_hysteresis: f32,
    #[serde(default, deserialize_with = "deserialize_settings")]
    pub settings: Map<String, Value>,
    #[serde(default)]
    pub actions: Vec<Action>,
    #[serde(default)]
    pub disabled_inputs: Vec<String>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerMode {
    #[default]
    Hold,
    Toggle,
}

#[derive(Default)]
struct LayerState {
    held: u8,
    blocked: bool,
    latch: flexinput_engine::eval::SwitchLatch,
}

/// Lifecycle and physical-condition adapter; the latch is FlexInput's switch.
#[derive(Default)]
pub struct LayerActivation {
    states: Vec<LayerState>,
    actions: crate::engine::layer_actions::LayerActions,
}
impl LayerActivation {
    pub fn has_action_conditions(&self) -> bool {
        !self.actions.is_empty()
    }

    pub fn sample(
        &mut self,
        profile: &Profile,
        allow_edges: bool,
        value: impl FnMut(&str, bool) -> f32,
    ) -> Vec<usize> {
        self.sample_at(profile, allow_edges, 0, value)
    }

    /// Called once for each FIFO control edge and through the drained input
    /// watermark. The host replaces the activation state on profile changes.
    pub fn sample_at(
        &mut self,
        profile: &Profile,
        allow_edges: bool,
        now_ns: u64,
        mut value: impl FnMut(&str, bool) -> f32,
    ) -> Vec<usize> {
        if self.states.len() != profile.layers.len() {
            self.states.resize_with(profile.layers.len(), Default::default);
            self.actions = crate::engine::layer_actions::LayerActions::new(profile);
        }
        if !self.actions.is_empty() {
            self.actions.sample(now_ns, allow_edges, |input| value(input, false));
        }
        let reset = profile.layer_reset_input.as_ref().is_some_and(|input| {
            crate::bindings::input_chord(input)
                .is_some_and(|parts| parts.iter().all(|p| value(p, false) > 0.5))
        });
        let mut active = Vec::new();
        for (index, (layer, state)) in profile.layers.iter().zip(&mut self.states).enumerate() {
            // Update every term even when one already decides the result.
            // Each analog input has its own press/release band.
            let any = layer.input.contains('|');
            let previous = state.held;
            let mut held = 0u8;
            let mut members = 0u8;
            let mut fresh = 0u8;
            for (i, part) in layer.input.split(['+', '|']).map(str::trim)
                .take(crate::bindings::MAX_CHORD).enumerate()
            {
                let bit = 1u8 << i;
                members |= bit;
                let (down, pulse) = if let Some(id) = part.strip_prefix("action:") {
                    self.actions.level(id)
                } else {
                    let was_down = previous & bit != 0;
                    let release = if was_down { layer.activation_hysteresis } else { 0. };
                    (value(part, was_down) > layer.activation_threshold - release, false)
                };
                if down { held |= bit; }
                if pulse { fresh |= bit; }
            }
            state.held = held;
            let pressed = if any { held != 0 } else { held == members };
            let exit = layer.exit_input.as_ref().is_some_and(|input| {
                crate::bindings::input_chord(input)
                    .is_some_and(|parts| parts.iter().all(|p| value(p, false) > 0.5))
            });
            if reset || exit || (!allow_edges && layer.activation_mode == LayerMode::Toggle) {
                state.latch = Default::default();
                state.blocked = pressed;
            }
            if !pressed {
                state.blocked = false;
            }
            let on = if reset || exit || state.blocked {
                false
            } else {
                match layer.activation_mode {
                    LayerMode::Hold => pressed,
                    LayerMode::Toggle => {
                        if fresh != 0 && (!any || held & !fresh == 0) {
                            state.latch.sample(false);
                        }
                        state.latch.sample(pressed)
                    }
                }
            };
            if on {
                active.push(index);
            }
        }
        active
    }
}
pub(crate) fn valid_action_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn validate_conditions(layer: &Layer, base: &Profile) -> Result<()> {
    let any = layer.input.contains('|');
    let parts = crate::bindings::unique_parts(&layer.input, if any { '|' } else { '+' })
        .context("配置层启用输入无效")?;
    ensure!(any || crate::bindings::compatible_inputs(&parts), "配置层启用输入无效");
    for item in parts {
        if let Some(id) = item.strip_prefix("action:") {
            ensure!(valid_action_id(id) && base.actions.iter().any(|a| a.id.as_deref() == Some(id)),
                "配置层「{}」引用的游戏动作不存在，请重新选择触发条件", layer.name);
        } else {
            ensure!(crate::profile::input_pin(item).is_some(), "配置层启用输入无效");
        }
    }
    Ok(())
}
fn default_threshold() -> f32 {
    0.5
}
fn default_hysteresis() -> f32 {
    0.1
}
fn deserialize_settings<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Map<String, Value>, D::Error> {
    let mut settings = Map::<String, Value>::deserialize(deserializer)?;
    let Some(Value::Object(gyro)) = settings.get_mut("gyro") else {
        return Ok(settings);
    };
    if matches!(gyro.get("aim_engine").and_then(Value::as_str), Some("studio" | "jsm")) {
        gyro.remove("aim_engine");
        if gyro.is_empty() {
            settings.remove("gyro");
            return Ok(settings);
        }
    }
    let Some(Value::Object(motion)) = gyro.get_mut("motion") else {
        return Ok(settings);
    };
    let Some(Value::Object(flick)) = motion.get_mut("flick") else {
        return Ok(settings);
    };
    // A layer selecting one of JSM's exclusive modes owns both flags, even
    // when an older layer only stored "only" and the base later changes.
    for (selected, other) in [("only", "rotate_only"), ("rotate_only", "only")] {
        if flick.get(selected).and_then(Value::as_bool) == Some(true) {
            flick.entry(other).or_insert(Value::Bool(false));
        }
    }
    // Only discard the retired key. New independent routes use flick.destination.
    if flick.remove("output").is_some() && flick.is_empty() {
        motion.remove("flick");
        if motion.is_empty() {
            gyro.remove("motion");
        }
        if gyro.is_empty() {
            settings.remove("gyro");
        }
    }
    Ok(settings)
}

pub fn merge(target: &mut Value, patch: &Value) {
    if patch
        .as_object()
        .is_some_and(|m| m.len() == 1 && m.get("clear") == Some(&Value::Bool(true)))
    {
        *target = Value::Null;
        return;
    }
    if let (Some(dst), Some(src)) = (target.as_object_mut(), patch.as_object()) {
        for (key, value) in src {
            merge(dst.entry(key).or_insert(Value::Null), value);
        }
    } else {
        *target = patch.clone();
    }
}
fn input_key(input: &str) -> String {
    let mut parts: Vec<_> = input.split('+').map(str::trim).collect();
    parts.sort();
    parts.join("+")
}
pub fn resolve(base: &Profile, active: &[usize]) -> Result<Profile> {
    let mut value = serde_json::to_value(base)?;
    value["layers"] = Value::Array(vec![]);
    let mut actions = base.actions.clone();
    for &index in active {
        let layer = base.layers.get(index).context("配置层不存在")?;
        merge(&mut value, &Value::Object(layer.settings.clone()));
        actions.retain(|a| {
            !layer
                .disabled_inputs
                .iter()
                .chain(layer.actions.iter().map(|a| &a.input))
                .any(|input| input_key(input) == input_key(&a.input))
        });
        actions.extend(layer.actions.clone());
    }
    value["actions"] = serde_json::to_value(actions)?;
    Ok(serde_json::from_value(value)?)
}
pub fn validate(base: &Profile) -> Result<()> {
    ensure!(base.layer_reset_input.as_ref().is_none_or(|input| crate::bindings::input_chord(input).is_some()), "返回基础层输入无效");
    if base.layers.is_empty() {
        return Ok(());
    }
    ensure!(
        base.layers.len() <= 8,
        "每个游戏配置最多支持 8 个配置层"
    );
    ensure!(
        base.actions.len() + base.layers.iter().map(|l| l.actions.len()).sum::<usize>() <= 128,
        "基础层与所有配置层合计最多 128 个动作"
    );
    let mut ids = std::collections::HashSet::new();
    for layer in &base.layers {
        ensure!(layer.exit_input.as_ref().is_none_or(|input| crate::bindings::input_chord(input).is_some()), "关闭配置层输入无效");
        for (key, enabled) in [("dualsense_triggers", base.feedback.dualsense_triggers), ("dualsense_speaker", base.feedback.dualsense_speaker), ("dualsense_bt_haptics", base.feedback.dualsense_bt_haptics)] {
            if let Some(value) = layer.settings.get("feedback").and_then(|v| v.get(key)) {
                ensure!(value.as_bool() == Some(enabled), "DualSense feedback routing is a base-profile setting");
            }
        }
        if let Some(enabled) = layer.settings.get("feedback").and_then(|v| v.get("audio_haptics_enabled")) {
            ensure!(enabled.as_bool() == Some(base.feedback.audio_haptics_enabled), "Audio haptics mode is a base-profile device setting; layers may change its gain");
        }
        ensure!(
            layer.activation_threshold.is_finite()
                && (0.05..=0.95).contains(&layer.activation_threshold)
                && layer.activation_hysteresis.is_finite()
                && (0.0..=0.3).contains(&layer.activation_hysteresis)
                && layer.activation_hysteresis < layer.activation_threshold,
            "配置层触发阈值或释放回差无效"
        );
        ensure!(
            !layer.id.is_empty() && layer.id.len() <= 64 && ids.insert(&layer.id),
            "配置层标识重复或无效"
        );
        ensure!(
            !layer.name.trim().is_empty() && layer.name.chars().count() <= 60,
            "配置层名称需为 1–60 个字符"
        );
        validate_conditions(layer, base)?;
        ensure!(
            layer.settings.keys().all(|k| matches!(
                k.as_str(),
                "gyro"
                    | "gamepad_bindings"
                    | "input"
                    | "feedback"
                    | "touchpad"
                    | "stick_mouse"
                    | "stick_deadzone"
                    | "stick_zones"
                    | "stick_curves"
                    | "stick_rebound_ms"
            )),
            "配置层只能覆盖体感、摇杆和动作，不能改变输出设备"
        );
        ensure!(
            layer
                .settings
                .get("gamepad_bindings")
                .is_none_or(Value::is_array),
            "配置层的手柄映射需为列表"
        );
        ensure!(
            layer.disabled_inputs.len() <= 128
                && layer
                    .disabled_inputs
                    .iter()
                    .all(|v| crate::bindings::input_chord(v).is_some()),
            "配置层禁用输入无效"
        );
    }
    // At most eight layers means 255 nonempty combinations. Validating only
    // each layer and the full stack misses conflicts masked by a later layer.
    for mask in 1..(1usize << base.layers.len()) {
        let active: Vec<_> = (0..base.layers.len())
            .filter(|index| mask & (1 << index) != 0)
            .collect();
        resolve(base, &active)?.validate().with_context(|| {
            format!(
                "配置层组合 {} 无效",
                active
                    .iter()
                    .map(|index| base.layers[*index].name.as_str())
                    .collect::<Vec<_>>()
                    .join(" + ")
            )
        })?;
    }
    Ok(())
}
