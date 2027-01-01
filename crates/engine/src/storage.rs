use crate::{
    engine::Engine,
    profile::Profile,
    shortcut::{ShortcutRule, ShortcutTrigger},
};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io::Write,
    path::{Path, PathBuf},
};
mod game_import;
pub use game_import::game_import_profile_ids;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProfileEntry {
    pub id: String,
    pub profile: Profile,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "profile_id", rename_all = "snake_case")]
pub enum SwitchTarget {
    #[default]
    None,
    Restore,
    Profile(String),
}
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetiredKeyboardBackend { Legacy, HidMaestro }
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetiredGamepadBackend { Vigem, HidMaestro, UsbIp }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub shortcuts_enabled: bool,
    pub ui_bindings: crate::navigation::UiBindings,
    pub version: u32,
    pub onboarding_pending: bool,
    // Only a freshly seeded workspace needs this prompt. Older settings have
    // already established their language, even if onboarding was interrupted.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub language_selection_pending: bool,
    pub selected_profile: String,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub device_profiles: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub games: Vec<crate::game_library::Game>,
    #[serde(skip_serializing_if = "crate::game_detection::GameDetection::is_default")]
    pub game_detection: crate::game_detection::GameDetection,
    pub device_path: String,
    // Pre-v39 settings stored backend preferences. Consume them once without
    // changing the user's game profiles. Neither selector affects output.
    #[serde(rename = "output_backend", skip_serializing)]
    pub obsolete_output_backend: Option<RetiredKeyboardBackend>,
    #[serde(rename = "gamepad_backend", skip_serializing)]
    pub obsolete_gamepad_backend: Option<RetiredGamepadBackend>,
    pub mouse_display_sync: bool,
    pub io_rates: crate::timing::IoRates,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub flydigi_inputs: BTreeMap<String, crate::sdl::FlydigiInput>,
    pub auto_hide: bool,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub hide_targets: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub hide_interfaces: BTreeMap<String, Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub hide_overrides: BTreeMap<String, bool>,
    #[serde(default,skip_serializing_if="std::ops::Not::not")]
    pub quick_panels: bool,
    pub dualsense_lights: crate::controller_lights::Lights,
    pub dualsense_speaker_volume: u8,
    pub battery_threshold: u8,
    pub auto_start_mapping: bool,
    pub map_on_connect: bool,
    pub stop_on_disconnect: bool,
    pub notifications: Notifications,
    pub close_to_tray: bool,
    pub overlay_enabled: bool,
    pub overlay_duration_ms: u32,
    pub overlay_position: OverlayPosition,
    pub controller_overlay: ControllerOverlaySettings,
    pub language: Language,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub update_source: Option<UpdateSource>,
    pub cursor_enabled: bool,
    pub cursor_debounce_ms: u32,
    pub cursor_shown: SwitchTarget,
    pub cursor_hidden: SwitchTarget,
    pub shortcut_profile: Option<String>,
    pub shortcut_key: Option<crate::shortcut::Shortcut>,
    pub shortcut_pad: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shortcut_rules: Option<Vec<ShortcutRule>>,
    pub calibrations: BTreeMap<String, [f32; 3]>,
    pub motion_calibrations: BTreeMap<String, crate::motion_config::SensorCalibration>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            version: 1,
            shortcuts_enabled: false,
            ui_bindings: Default::default(),
            onboarding_pending: false,
            language_selection_pending: false,
            selected_profile: "gyro".into(),
            device_profiles: BTreeMap::new(),
            games: Vec::new(),
            game_detection: Default::default(),
            device_path: String::new(),
            obsolete_output_backend: None,
            obsolete_gamepad_backend: None,
            mouse_display_sync: false,
            io_rates: Default::default(),
            flydigi_inputs: Default::default(),
            auto_hide: true,
            hide_targets: BTreeMap::new(),
            hide_interfaces: BTreeMap::new(),
            hide_overrides: BTreeMap::new(),
            quick_panels: false,
            dualsense_lights: Default::default(),
            dualsense_speaker_volume: crate::protocol::default_speaker_volume(),
            battery_threshold: 20,
            auto_start_mapping: false,
            map_on_connect: false,
            stop_on_disconnect: false,
            notifications: Notifications::default(),
            close_to_tray: true,
            overlay_enabled: true,
            overlay_duration_ms: 2500,
            overlay_position: OverlayPosition::default(),
            controller_overlay: ControllerOverlaySettings::default(),
            language: Language::ZhCn,
            update_source: None,
            cursor_enabled: false,
            cursor_debounce_ms: 250,
            cursor_shown: SwitchTarget::None,
            cursor_hidden: SwitchTarget::None,
            shortcut_profile: None,
            shortcut_key: Some(Default::default()),
            shortcut_pad: None,
            shortcut_rules: None,
            calibrations: BTreeMap::new(),
            motion_calibrations: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Notifications {
    pub mapping: bool,
    pub profile: bool,
    pub fault: bool,
    pub battery: bool,
    pub connection: bool,
    pub saved: bool,
    pub software: bool,
    pub plugins: bool,
    pub monitor: Option<String>,
}
impl Default for Notifications {
    fn default() -> Self {
        Self {
            mapping: true, profile: true, fault: true, battery: true,
            connection: false, saved: false, software: false, plugins: false, monitor: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlayPosition {
    TopLeft,
    TopRight,
    BottomLeft,
    #[default]
    BottomRight,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ControllerOverlaySettings {
    pub crosshair: Crosshair,
    /// The desktop WebView and the recording source have independent lifetimes.
    pub enabled: bool,
    pub obs_enabled: bool,
    #[serde(default)] // Previously saved overlay settings always displayed the controller.
    pub content: OverlayContent,
    pub width: u32,
    pub opacity: u32,
    pub position: OverlayPosition,
    pub monitor: Option<String>,
    pub follow_motion: bool,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlayContent {
    #[default]
    Controller,
    KeyMouse,
    Both,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrosshairShape { Dot, Cross, Ring }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CrosshairMode { Always, Hold, Toggle }

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Crosshair {
    pub enabled: bool,
    pub shape: CrosshairShape,
    pub color: String,
    pub size: u32,
    pub opacity: u32,
    pub mode: CrosshairMode,
    pub button: String,
    pub monitor: Option<String>,
}
impl Default for Crosshair {
    fn default() -> Self {
        Self {
            enabled: false,
            shape: CrosshairShape::Dot,
            color: "#42ff88".into(),
            size: 8,
            opacity: 100,
            mode: CrosshairMode::Always,
            button: "left_trigger".into(),
            monitor: None,
        }
    }
}
impl Crosshair {
    pub fn input_index(&self) -> Option<usize> {
        let buttons = crate::profile::BUTTONS;
        match self.button.as_str() {
            "left_trigger" => Some(buttons.len()),
            "right_trigger" => Some(buttons.len() + 1),
            other => buttons.iter().position(|&b| b == other),
        }
    }
}
impl Default for ControllerOverlaySettings {
    fn default() -> Self {
        Self {
            enabled: false,
            obs_enabled: false,
            content: OverlayContent::KeyMouse,
            crosshair: Crosshair::default(),
            width: 320,
            opacity: 100,
            position: OverlayPosition::BottomLeft,
            monitor: None,
            follow_motion: true,
        }
    }
}
impl ControllerOverlaySettings {
    pub fn validate(&self) -> Result<()> {
        let c = &self.crosshair;
        if !(2..=64).contains(&c.size) || !(1..=100).contains(&c.opacity)
            || c.color.len() != 7 || !c.color.starts_with('#')
            || !c.color[1..].bytes().all(|b| b.is_ascii_hexdigit())
            || c.input_index().is_none()
            || c.monitor.as_ref().is_some_and(|s| s.len() > 256 || s.chars().any(char::is_control))
        {
            bail!("游戏准心设置无效");
        }
        if !(160..=640).contains(&self.width) || !(20..=100).contains(&self.opacity) {
            bail!("悬浮手柄宽度应为 160–640，透明度应为 20–100%");
        }
        if self.monitor.as_ref().is_some_and(|name| {
            name.len() > 256 || name.chars().any(char::is_control)
        }) {
            bail!("悬浮手柄显示器设置无效");
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Language {
    #[default]
    #[serde(rename = "zh-CN")]
    ZhCn,
    #[serde(rename = "en")]
    En,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateSource {
    GitHub,
    Sealos,
}

impl Settings {
    /// Legacy opt-outs live in hide_targets. New preferences keep the physical association.
    pub fn hiding_for(&self, path: &str) -> (bool, Option<&str>) {
        let key = path.to_lowercase();
        let target = self.hide_targets.get(&key).map(String::as_str);
        let enabled = self.hide_overrides.get(&key).copied()
            .unwrap_or(self.auto_hide && target != Some("off"));
        (enabled, target.filter(|id| enabled && *id != "off"))
    }

    pub fn hiding_interfaces(&self, path: &str) -> &[String] {
        self.hide_interfaces.get(&path.to_lowercase()).map(Vec::as_slice).unwrap_or_default()
    }

    pub fn effective_update_source(&self) -> UpdateSource {
        self.update_source.unwrap_or(match self.language {
            Language::ZhCn => UpdateSource::Sealos,
            Language::En => UpdateSource::GitHub,
        })
    }
}
#[derive(Clone)]
pub struct Store {
    pub root: PathBuf,
}
impl Store {
    pub fn open(root: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(root.join("profiles"))?;
        let store = Self { root };
        // Seed only the first workspace. Removing all profiles later is intentional.
        let first_workspace = !store.root.join("initialized").try_exists()?;
        if first_workspace {
            for (id, text) in [
                (
                    "keyboard",
                    include_str!("../../../examples/keyboard-mouse.toml"),
                ),
                (
                    "gamepad",
                    include_str!("../../../examples/native-gamepad.toml"),
                ),
                ("dualsense", include_str!("../../../examples/dualsense-passthrough.toml")),
            ] {
                if !store.profile_path(id)?.exists() {
                    store.save(&ProfileEntry {
                        id: id.into(),
                        profile: toml::from_str(text)?,
                    })?;
                }
            }
            if !store.root.join("settings.json").try_exists()? {
                store.save_settings(&Settings {
                    selected_profile: "gamepad".into(),
                    onboarding_pending: true,
                    language_selection_pending: true,
                    ..Settings::default()
                })?;
            }
        }
        // Upgrade existing libraries once. The old "gamepad" entry is editable,
        // so give the new Xbox preset its own ID on upgrade.
        let marker = store.root.join("passthrough-presets-v1");
        if !marker.try_exists()? {
            if !first_workspace {
                for (id, text) in [
                    ("xbox-passthrough", include_str!("../../../examples/native-gamepad.toml")),
                    ("dualsense", include_str!("../../../examples/dualsense-passthrough.toml")),
                ] {
                    if !store.profile_path(id)?.try_exists()? {
                        store.save(&ProfileEntry { id: id.into(), profile: toml::from_str(text)? })?;
                    }
                }
                if !store.root.join("settings.json").try_exists()? {
                    store.save_settings(&Settings { selected_profile: "xbox-passthrough".into(), ..Settings::default() })?;
                }
            }
            atomic_write(&marker, b"1")?;
        }
        if first_workspace {
            atomic_write(&store.root.join("initialized"), b"1")?;
        }
        Ok(store)
    }
    pub fn profile_path(&self, id: &str) -> Result<PathBuf> {
        validate_profile_id(id)?;
        Ok(self.root.join("profiles").join(format!("{id}.toml")))
    }
    pub fn profile_ids(&self) -> Result<Vec<String>> {
        let mut ids = vec![];
        for item in std::fs::read_dir(self.root.join("profiles"))? {
            let path = item?.path();
            if path.extension().and_then(|s| s.to_str()) != Some("toml") {
                continue;
            }
            let id = path
                .file_stem()
                .and_then(|s| s.to_str())
                .context("Invalid profile filename")?;
            ids.push(id.to_owned());
        }
        // A locked file can survive an interrupted rollback until the next startup.
        if let Ok(Some(pending)) = self.pending_game_import() {
            ids.retain(|id| !pending.contains(id));
        }
        Ok(ids)
    }
    pub fn load_profiles(&self, ids: Vec<String>) -> (Vec<ProfileEntry>, Vec<String>) {
        let mut entries = vec![];
        let mut warnings = vec![];
        for id in ids {
            match self.load(&id) {
                Ok(entry) => entries.push(entry),
                Err(e) => warnings.push(format!("配置 {id} 未加载：{e:#}。原文件已保留。")),
            }
        }
        entries.sort_by(|a, b| a.profile.name.cmp(&b.profile.name));
        (entries, warnings)
    }
    pub fn list(&self) -> Result<(Vec<ProfileEntry>, Vec<String>)> {
        Ok(self.load_profiles(self.profile_ids()?))
    }
    pub fn load(&self, id: &str) -> Result<ProfileEntry> {
        let path = self.profile_path(id)?;
        let text = read_small(&path)?;
        let profile = parse_profile(&text)?;
        Ok(ProfileEntry {
            id: id.to_owned(),
            profile,
        })
    }
    pub fn save(&self, entry: &ProfileEntry) -> Result<()> {
        let mut profile = entry.profile.clone();
        profile.materialize_gamepad_bindings();
        Engine::new(profile.clone())?;
        let path = self.profile_path(&entry.id)?;
        if let Ok(old) = read_small(&path) {
            if parse_profile(&old).is_ok() {
                atomic_write(&path.with_extension("toml.bak"), old.as_bytes())?;
            }
        }
        atomic_write(&path, toml::to_string_pretty(&profile)?.as_bytes())
    }
    pub fn delete(&self, id: &str) -> Result<()> {
        let path = self.profile_path(id)?;
        std::fs::remove_file(&path)?;
        let backup = path.with_extension("toml.bak");
        if backup.exists() {
            std::fs::remove_file(backup)?;
        }
        Ok(())
    }
    pub fn restore_backup(&self, id: &str) -> Result<ProfileEntry> {
        let path = self.profile_path(id)?;
        let text = read_small(&path.with_extension("toml.bak"))?;
        let profile = parse_profile(&text)?;
        // Preserve the rejected file for inspection instead of overwriting it.
        if path.exists() {
            std::fs::copy(&path, path.with_extension("toml.rejected"))?;
        }
        atomic_write(&path, text.as_bytes())?;
        Ok(ProfileEntry {
            id: id.into(),
            profile,
        })
    }
    pub fn settings(&self) -> Result<Settings> {
        let path = self.root.join("settings.json");
        if !path.exists() {
            return Ok(Settings::default());
        }
        let result = serde_json::from_str::<Settings>(&read_small(&path)?);
        let mut settings = match result {
            Ok(s) => s,
            Err(error) => {
                bail!("设置文件损坏，原文件已保留。请在运行与恢复中恢复设置备份：{error}")
            }
        };
        settings.validate()?;
        self.reconcile_game_files(&mut settings)?;
        // The regular atomic settings writer keeps the old file as a backup.
        if settings.obsolete_output_backend.is_some() || settings.obsolete_gamepad_backend.is_some() {
            settings.obsolete_output_backend = None;
            settings.obsolete_gamepad_backend = None;
            self.save_settings(&settings)?;
        }
        Ok(settings)
    }
    // A user can remove a TOML on disk, or restore settings from before a
    // deletion. Keep membership for existing files even if they need repair.
    fn reconcile_game_files(&self, settings: &mut Settings) -> Result<bool> {
        let mut missing = Vec::new();
        let desktop = &settings.game_detection.desktop_profile;
        if !desktop.is_empty() && matches!(self.profile_path(desktop)?.try_exists(), Ok(false)) {
            missing.push(desktop.clone());
        }
        for game in &settings.games {
            for id in &game.profile_ids {
                if id == desktop { continue; }
                if matches!(self.profile_path(id)?.try_exists(), Ok(false)) {
                    missing.push(id.clone());
                }
            }
        }
        for id in &missing { settings.forget_profile(id); }
        if !missing.is_empty() && settings.selected_profile.is_empty() {
            settings.selected_profile = self.list()?.0.first().map(|entry| entry.id.clone()).unwrap_or_default();
        }
        Ok(!missing.is_empty())
    }
    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        let bytes = Self::settings_bytes(settings)?;
        self.backup_settings()?;
        atomic_write(&self.root.join("settings.json"), &bytes)
    }
    fn settings_bytes(settings: &Settings) -> Result<Vec<u8>> {
        settings.validate()?;
        let bytes = serde_json::to_vec_pretty(settings)?;
        if bytes.len() > MAX_PROFILE_BYTES { bail!("File exceeds 512 KB"); }
        Ok(bytes)
    }
    fn backup_settings(&self) -> Result<()> {
        let path = self.root.join("settings.json");
        if let Ok(old) = read_small(&path) {
            if serde_json::from_str::<Settings>(&old).is_ok() {
                atomic_write(&self.root.join("settings.json.bak"), old.as_bytes())?;
            }
        }
        Ok(())
    }
    pub fn restore_settings(&self) -> Result<Settings> {
        let text = read_small(&self.root.join("settings.json.bak"))?;
        let mut settings: Settings = serde_json::from_str(&text)?;
        settings.validate()?;
        let was_pending = settings.onboarding_pending || settings.language_selection_pending;
        settings.onboarding_pending = false;
        settings.language_selection_pending = false;
        let bytes = if self.reconcile_game_files(&mut settings)? || was_pending {
            serde_json::to_vec_pretty(&settings)?
        } else {
            text.into_bytes()
        };
        atomic_write(&self.root.join("settings.json"), &bytes)?;
        Ok(settings)
    }
}
impl Settings {
    /// An explicit list, including an empty list, replaces the legacy shortcut fields.
    pub fn effective_shortcut_rules(&self) -> Vec<ShortcutRule> {
        if let Some(rules) = &self.shortcut_rules {
            return rules.clone();
        }
        let Some(target) = &self.shortcut_profile else {
            return Vec::new();
        };
        self.shortcut_key
            .iter()
            .cloned()
            .map(|key| ShortcutTrigger::Keyboard { key })
            .chain(
                self.shortcut_pad
                    .iter()
                    .cloned()
                    .map(|input| ShortcutTrigger::Gamepad { input }),
            )
            .map(|trigger| ShortcutRule {
                trigger,
                target: target.clone(),
                return_on_repeat: true,
            })
            .collect()
    }

    pub fn validate(&self) -> Result<()> {
        if self.version != 1 {
            bail!("Unsupported settings version");
        }
        if self.hide_overrides.keys().any(|path| path.is_empty() || path.len() > 2048) {
            bail!("Invalid controller hiding preference");
        }
        if self.hide_interfaces.iter().any(|(path, ids)| {
            path.is_empty() || path.len() > 2048 || !(1..=8).contains(&ids.len())
                || ids.iter().any(|id| !crate::visibility::policy::valid_physical_id(id))
        }) {
            bail!("Invalid controller interface selection");
        }
        if self.hide_targets.iter().any(|(path,id)| path.is_empty() || path.len()>2048 || (id!="off" && !crate::visibility::policy::valid_physical_id(id))) {
            bail!("Invalid controller hiding association");
        }
        self.ui_bindings.validate()?;
        let start = format!("F{}", self.ui_bindings.start_function);
        let stop = format!("F{}", self.ui_bindings.stop_function);
        let gestures = [Some(self.ui_bindings.gesture), self.ui_bindings.start_pad, self.ui_bindings.stop_pad];
        let global = self.effective_shortcut_rules();
        for rule in global.iter().chain(self.games.iter().filter_map(|game| game.switching.as_ref()).flat_map(|policy| &policy.shortcut_rules)) {
            let conflict = match &rule.trigger {
                crate::shortcut::ShortcutTrigger::Keyboard { key } => key.key == stop || key.key == start ||
                    (self.quick_panels && key.ctrl && key.alt && !key.shift && matches!(key.key.as_str(),"M"|"P")),
                crate::shortcut::ShortcutTrigger::Gamepad { input } => gestures.iter().flatten().any(|pair|
                    pair.iter().all(|&i| input.split('+').any(|part| part.trim() == crate::profile::BUTTONS[i as usize]))),
            };
            anyhow::ensure!(!conflict, "快捷键已被占用");
        }
        self.io_rates.validate()?;
        anyhow::ensure!(self.flydigi_inputs.len()<=128 && self.flydigi_inputs.keys().all(|k| !k.is_empty() && k.len()<2048), "Invalid Flydigi input preferences");
        self.validate_games()?;
        self.game_detection.validate(&self.games)?;
        self.controller_overlay.validate()?;
        anyhow::ensure!(self.dualsense_lights.valid(), "Invalid controller lights");
        anyhow::ensure!(self.dualsense_speaker_volume <= 100, "Invalid controller volume");
        anyhow::ensure!(matches!(self.battery_threshold, 0 | 10 | 20 | 30), "Invalid battery threshold");
        if !(1000..=8000).contains(&self.overlay_duration_ms) {
            bail!("配置提示显示时长应在 1 到 8 秒之间");
        }
        if self.cursor_debounce_ms > 5000 {
            bail!("光标状态确认时间应在 0 到 5000 毫秒之间");
        }
        if let Some(rules) = &self.shortcut_rules {
            crate::shortcut::validate_shortcut_rules(rules)?;
        } else {
            if let Some(key) = &self.shortcut_key {
                key.validate()?;
            }
            if let Some(input) = &self.shortcut_pad {
                crate::shortcut::validate_pad_input(input)?;
            }
        }
        for calibration in self.motion_calibrations.values() {
            calibration.validate()?;
        }
        if self
            .calibrations
            .values()
            .flatten()
            .any(|x| !x.is_finite() || x.abs() > 0.15)
        {
            bail!("Invalid device calibration");
        }
        Ok(())
    }
}

pub(crate) fn validate_profile_id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 80
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        bail!("Invalid profile ID");
    }
    Ok(())
}

pub const MAX_PROFILE_BYTES: usize = 512 * 1024;

/// Decode the stored format before initializing an engine. Sharing uses this
/// boundary to disable custom scripts in profiles received from other users.
pub fn decode_profile(text: &str) -> Result<Profile> {
    if text.len() > MAX_PROFILE_BYTES {
        bail!("配置文件超过 512 KB");
    }
    match toml::from_str::<Profile>(text) {
        Ok(mut profile) => {
            crate::touchpad::zones::upgrade(&mut profile);
            profile.materialize_gamepad_bindings();
            Ok(profile)
        }
        Err(error) => {
            if toml::from_str::<toml::Table>(text).is_ok_and(|table| table.contains_key("jsm")) {
                bail!("这份旧版配置需要转换。请在「导入文本配置」中选择此 TOML 文件。");
            }
            Err(error).context("配置格式错误")
        }
    }
}

pub fn parse_profile(text: &str) -> Result<Profile> {
    let profile = decode_profile(text)?;
    Engine::new(profile.clone())?;
    Ok(profile)
}
pub fn read_small(path: &Path) -> Result<String> {
    use std::io::Read;
    let mut text = String::new();
    std::fs::File::open(path)?
        .take(MAX_PROFILE_BYTES as u64 + 1)
        .read_to_string(&mut text)?;
    if text.len() > MAX_PROFILE_BYTES {
        bail!("File exceeds 512 KB");
    }
    Ok(text)
}
pub fn atomic_write(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path.parent().context("Missing parent directory")?;
    std::fs::create_dir_all(parent)?;
    let temp = parent.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        atomic_replace(&temp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temp);
    }
    result
}

fn atomic_replace(from: &Path, to: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };
        let from: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    #[cfg(not(windows))]
    std::fs::rename(from, to)?;
    Ok(())
}
