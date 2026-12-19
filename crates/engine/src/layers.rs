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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patch: Option<MappingPatch>,
}
/// Absence preserves the original whole-input replacement and fixed priority.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct MappingPatch {
    pub removed: Vec<String>,
    pub removed_pad: Vec<String>,
    pub pad: Vec<crate::gamepad_bindings::GamepadBinding>,
}

pub(crate) fn operation(token: &str) -> Option<(&str, &str)> {
    let rest = token.strip_prefix("layer:")?;
    if rest == "reset" { return Some(("reset", "")); }
    let (kind, id) = rest.split_once(':')?;
    (matches!(kind, "hold" | "toggle" | "on" | "off") && valid_action_id(id)).then_some((kind,id))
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
    pub change_cue: crate::profile::LayerCue,
    states: Vec<LayerState>,
    stack: Vec<usize>,
    latched: u8,
    scoped: Vec<(usize, crate::engine::layer_actions::LayerActions)>,
    prepared: Vec<(Vec<usize>, Profile)>,
    actions: crate::engine::layer_actions::LayerActions,
}
impl LayerActivation {
    pub fn has_action_conditions(&self) -> bool {
        !self.actions.is_empty() || !self.scoped.is_empty()
    }

    pub fn prepare(&mut self, profile: &Profile) -> Result<()> {
        *self = Self::default();
        ensure!(profile.layers.len() <= 8, "每个游戏配置最多支持 8 个配置层");
        self.states.resize_with(profile.layers.len(), Default::default);
        self.actions = crate::engine::layer_actions::LayerActions::new(profile);
        if !profile.layers.is_empty() {
            let mut base = resolve(profile, &[])?;
            base.materialize_gamepad_bindings();
            base.validate()?;
            self.prepared.push((Vec::new(), base));
        }
        for (i, layer) in profile.layers.iter().enumerate() {
            let mut resolved = resolve(profile, &[i])?;
            resolved.materialize_gamepad_bindings();
            resolved.validate()?;
            if layer.actions.iter().any(|action| action.output.contains("layer:")) {
                self.scoped.push((i, crate::engine::layer_actions::LayerActions::scoped(&resolved, profile, i)));
            }
            self.prepared.push((vec![i], resolved));
        }
        Ok(())
    }

    /// Clear edge/latch history but keep validated profiles and chord tables.
    pub fn reset_input(&mut self) {
        self.latched = 0;
        self.stack.clear();
        self.states.iter_mut().for_each(|state| *state = LayerState::default());
        self.actions.reset();
        for (_, actions) in &mut self.scoped { actions.reset(); }
    }

    pub fn apply(&mut self, base: &Profile, active: &[usize], engine: &mut crate::engine::Engine) -> Result<bool> {
        let profile = self.resolved(base, active)?;
        // Per-side trigger transitions are incremental. Suspending the entire
        // relay here would discard the game's last command for the other side.
        let mut previous = engine.profile.feedback.clone();
        previous.left_trigger = profile.feedback.left_trigger;
        previous.right_trigger = profile.feedback.right_trigger;
        let changed = previous != profile.feedback;
        engine.apply_prepared_layer(profile)?;
        Ok(changed)
    }

    fn resolved(&mut self, base: &Profile, active: &[usize]) -> Result<Profile> {
        if let Some((_, cached)) = self.prepared.iter().find(|(key, _)| key == active) {
            return Ok(cached.clone());
        }
        let mut next = resolve(base, active)?;
        next.materialize_gamepad_bindings();
        next.validate()?;
        if self.prepared.len() >= 24 { self.prepared.remove(base.layers.len() + 1); }
        self.prepared.push((active.to_vec(), next.clone()));
        Ok(next)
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
        value: impl FnMut(&str, bool) -> f32,
    ) -> Vec<usize> {
        self.update_at(profile, allow_edges, now_ns, value).to_vec()
    }

    pub fn update_at(&mut self, profile: &Profile, allow_edges: bool, now_ns: u64,
        mut value: impl FnMut(&str, bool) -> f32,
    ) -> &[usize] {
        if self.states.len() != profile.layers.len() {
            if self.prepare(profile).is_err() { *self = Self::default(); return &self.stack; }
        }
        let mut commands = crate::engine::layer_actions::Commands::default();
        self.actions.sample(now_ns, allow_edges, &mut value, &self.stack, None, &mut commands);
        let mut children = [0u8; 8];
        for (owner, actions) in &mut self.scoped {
            let root_holds = std::mem::take(&mut commands.held);
            actions.sample(now_ns, allow_edges, &mut value, &self.stack, Some(*owner), &mut commands);
            children[*owner] = std::mem::replace(&mut commands.held, root_holds);
        }
        if !allow_edges { self.latched = 0; }
        self.latched = ((self.latched | commands.on) ^ commands.toggle) & !commands.off;
        let reset = commands.reset || profile.layer_reset_input.as_ref().is_some_and(|input| {
            crate::bindings::input_chord(input)
                .is_some_and(|parts| parts.iter().all(|p| value(p, false) > 0.5))
        });
        let mut cancelled = 0;
        let mut active = 0u8;
        for (index, (layer, state)) in profile.layers.iter().zip(&mut self.states).enumerate() {
            // Update every term even when one already decides the result.
            // Each analog input has its own press/release band.
            let any = layer.input.contains('|');
            let previous = state.held;
            let mut held = 0u8;
            let mut members = 0u8;
            let mut fresh = 0u8;
            for (i, part) in layer.input.split(['+', '|']).map(str::trim).filter(|p| !p.is_empty())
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
            let pressed = !layer.input.is_empty() && if any { held != 0 } else { held == members };
            let bit = 1u8 << index;
            let exit = commands.off & bit != 0 || layer.exit_input.as_ref().is_some_and(|input| {
                crate::bindings::input_chord(input)
                    .is_some_and(|parts| parts.iter().all(|p| value(p, false) > 0.5))
            });
            if reset || exit { self.latched &= !bit; cancelled |= bit; }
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
            if on || (!reset && !exit && (self.latched | commands.held) & bit != 0) {
                active |= bit;
            }
        }
        if cancelled != 0 {
            self.actions.cancel_holds(cancelled);
            for (_, actions) in &mut self.scoped { actions.cancel_holds(cancelled); }
        }
        // A cycle of scoped holds must not keep itself alive after the last
        // independent owner releases. Follow only edges reachable from roots.
        loop {
            let before = active;
            for (owner, _) in &self.scoped {
                if active & (1 << *owner) != 0 { active |= children[*owner] & !cancelled; }
            }
            if before == active { break; }
        }
        for (owner, actions) in &mut self.scoped {
            if active & (1 << *owner) == 0 { actions.cancel_holds(u8::MAX); }
        }
        self.change_cue = Default::default();
        let previous = self.stack.iter().fold(0u8, |mask,i| mask | (1 << i));
        for (i, cue) in commands.cues.iter().enumerate() {
            if (previous ^ active) & (1 << i) != 0 {
                self.change_cue.haptic = self.change_cue.haptic.max(cue.haptic);
                self.change_cue.show_name |= cue.show_name;
            }
        }
        self.stack.retain(|&i| active & (1 << i) != 0);
        for i in 0..profile.layers.len() {
            if active & (1 << i) == 0 || self.stack.contains(&i) { continue; }
            if profile.layers[i].patch.is_some() {
                self.stack.push(i);
            } else {
                let pos = self.stack.partition_point(|&j| profile.layers[j].patch.is_none() && j < i);
                self.stack.insert(pos, i);
            }
        }
        &self.stack
    }
}
pub(crate) fn valid_action_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn validate_conditions(layer: &Layer, base: &Profile) -> Result<()> {
    if layer.patch.is_some() && layer.input.is_empty() { return Ok(()); }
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
pub(crate) fn input_key(input: &str) -> String {
    let mut parts: Vec<_> = input.split('+').map(str::trim).collect();
    parts.sort();
    parts.join("+")
}
pub fn resolve(base: &Profile, active: &[usize]) -> Result<Profile> {
    let mut root = base.clone();
    root.layers.clear();
    if active.is_empty() { return Ok(root); }
    if active.iter().any(|&i| base.layers.get(i).is_some_and(|l| l.patch.is_some())) {
        root.materialize_gamepad_bindings();
    }
    let mut value = serde_json::to_value(&root)?;
    value["layers"] = Value::Array(vec![]);
    let mut actions = base.actions.clone();
    for &index in active {
        let layer = base.layers.get(index).context("配置层不存在")?;
        merge(&mut value, &Value::Object(layer.settings.clone()));
        if let Some(patch) = &layer.patch {
            actions.retain(|a| {
                !layer.disabled_inputs.iter().any(|input| input_key(input) == input_key(&a.input))
                    && !a.id.as_ref().is_some_and(|id| patch.removed.contains(id)
                        || layer.actions.iter().any(|new| new.id.as_ref() == Some(id)))
            });
            if let Some(pad) = value["gamepad_bindings"].as_array_mut() {
                pad.retain(|item| {
                    let input = item["input"].as_str().unwrap_or_default();
                    let trigger = item["trigger"].as_str().unwrap_or("down");
                    let output = item["output"].as_str().unwrap_or_default();
                    let key = format!("{}:{}:{}", input_key(input), trigger, output);
                    !patch.removed_pad.contains(&key)
                        && !layer.disabled_inputs.iter().any(|disabled| input_key(disabled) == input_key(input))
                });
                pad.extend(patch.pad.iter().map(serde_json::to_value).collect::<Result<Vec<_>, _>>()?);
            }
            actions.extend(layer.actions.clone());
            continue;
        }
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
    if !base.layers.is_empty() {
        for action in base.actions.iter().chain(base.layers.iter().flat_map(|l| &l.actions)) {
            for (kind,id) in action.output.split('+').filter_map(|part| operation(part.trim())) {
                ensure!(kind == "reset" || base.layers.iter().any(|layer| layer.id == id), "Unknown layer target: {id}");
                ensure!(kind != "hold" || (action.trigger == crate::profile::Trigger::Down && !action.toggle),
                    "Hold layer requires a held action");
            }
        }
    }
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
        if let Some(value) = layer.settings.get("feedback").and_then(|v| v.get("feedback_device")) {
            ensure!(*value == serde_json::to_value(base.feedback.feedback_device)?, "Feedback device is a base-profile setting");
        }
        for (key, enabled) in [("dualsense_rumble", base.feedback.dualsense_rumble), ("dualsense_triggers", base.feedback.dualsense_triggers), ("dualsense_speaker", base.feedback.dualsense_speaker), ("dualsense_bt_haptics", base.feedback.dualsense_bt_haptics)] {
            if let Some(value) = layer.settings.get("feedback").and_then(|v| v.get(key)) {
                ensure!(value.as_bool() == Some(enabled), "DualSense feedback routing is a base-profile setting");
            }
        }
        if let Some(effect) = layer.settings.get("feedback").and_then(|v| v.get("flydigi")) {
            ensure!(serde_json::from_value::<crate::haptics::flydigi::Config>(effect.clone())? == base.feedback.flydigi, "Flydigi settings belong to the base profile");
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
                    | "trigger_stages"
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
