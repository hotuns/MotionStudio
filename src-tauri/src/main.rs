#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod binding_window;
mod client;
mod component_removal;
mod components;
mod controller_overlay;
mod crosshair;
mod radial;
mod game_calibration;
mod curve_scan;
mod game_library;
mod game_policy;
mod game_windows;
mod game_share;
mod hid_inventory;
mod import_files;
mod config_open;
mod installers;
mod uninstall;
mod obs_overlay;
mod output_probe;
mod overlay;
mod policy;
mod quick;
mod personal;
mod practice;
mod profile_share;
mod cloud_share;
mod runtime;
mod distribution;
mod integration;
mod plugins;
mod user_plugins;
mod backups;
mod stick_precision;
mod tray;
mod updates;

use client::Client;
use motion_core::{
    jsm_import::{self, JsmFile, JsmImport},
    profile::Profile,
    protocol::{Command, RunConfig},
    storage::{ProfileEntry, Settings, Store, SwitchTarget},
    switching::SwitchHistory,
};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{Manager, State};

#[derive(Clone)]
pub struct AppState {
    pub client: Arc<Client>,
    pub store: Store,
    pub settings: Arc<Mutex<Settings>>,
    pub history: Arc<Mutex<SwitchHistory>>,
    pub operations: Arc<Mutex<()>>,
    pub shortcut_capture_until: Arc<Mutex<Option<std::time::Instant>>>,
    pub switch_input_revision: Arc<std::sync::atomic::AtomicU64>,
    pub game_ui: Arc<game_policy::Ui>,
    pub startup_warnings: Vec<String>,
    pub overlay: overlay::Overlay,
    pub crosshair: crosshair::Display,
    pub dualsense_plugin: Arc<std::sync::atomic::AtomicBool>,
    pub overlay_plugin: controller_overlay::PluginRuntime,
    pub game_calibration: game_calibration::CalibrationWindow,
    pub curve_scan: curve_scan::Scanner,
}
fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}
async fn background<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(text)?
}
fn active(state: &AppState) -> bool {
    let snapshot = state.client.snapshot.lock().unwrap();
    if snapshot.status.ui_navigation {
        return false;
    }
    matches!(
        snapshot.status.state.as_str(),
        "running"
            | "observing"
            | "waiting"
            | "preparing_output"
            | "calibrating"
            | "capturing"
            | "capture_release"
    )
}

fn record_profile_use(state: &AppState, id: Option<&str>, device_path: Option<String>) -> Result<Settings, String> {
    state.history.lock().map_err(text)?.clear();
    state.switch_input_revision.fetch_add(1, std::sync::atomic::Ordering::Release);
    let mut current = state.settings.lock().map_err(text)?;
    let mut next = current.clone();
    if !current.device_path.is_empty() && !current.selected_profile.is_empty() {
        next.device_profiles.entry(current.device_path.to_lowercase())
            .or_insert_with(|| current.selected_profile.clone());
    }
    if let Some(id) = id {
        next.remember_manual_profile(id);
        next.selected_profile = id.into();
        let path = device_path.as_deref().unwrap_or(&current.device_path);
        if !path.is_empty() { next.device_profiles.insert(path.to_lowercase(), id.into()); }
    }
    if let Some(path) = device_path {
        next.device_path = path;
    }
    state.store.save_settings(&next).map_err(text)?;
    *current = next.clone();
    if id.is_some() {
        state.client.snapshot.lock().map_err(text)?.game_selection = None;
    }
    Ok(next)
}

pub fn apply_profile(state: &AppState, id: &str) -> Result<(), String> {
    let entry = state.store.load(id).map_err(text)?;
    apply_entry(state, entry)
}
fn apply_entry(state: &AppState, entry: ProfileEntry) -> Result<(), String> {
    let id = entry.id.as_str();
    state.client.request(Command::Apply {
        profile_id: id.into(),
        profile: Box::new(entry.profile),
        profile_file: state.store.profile_path(id).map_err(text)?,
    })
}
pub fn apply_cursor_profile(state: &AppState, id: &str) -> Result<(), String> {
    let entry = state.store.load(id).map_err(text)?;
    state.client.request(Command::ApplyCursor {
        profile_id: id.into(),
        profile: Box::new(entry.profile),
        profile_file: state.store.profile_path(id).map_err(text)?,
    })
}
pub fn notify_profile(state: &AppState, id: &str) {
    if let Ok(entry) = state.store.load(id) {
        let settings = state.settings.lock().unwrap().clone();
        if !settings.notifications.profile { return; }
        if let Err(error) = state.overlay.show(&settings, &entry.profile.name) {
            state.client.log(error);
        }
    }
}
#[tauri::command]
fn update_notice(window: tauri::WebviewWindow, state: State<'_, AppState>, plugins: bool) -> Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let settings = state.settings.lock().map_err(text)?.clone();
    let en = settings.language == motion_core::storage::Language::En;
    let message = if plugins && settings.notifications.plugins {
        if en { "Plugin updates available" } else { "插件有可用更新" }
    } else if !plugins && settings.notifications.software {
        if en { "Motion Studio update available" } else { "Motion Studio 有新版本" }
    } else { return Ok(()); };
    state.overlay.show(&settings, message)
}
#[tauri::command]
async fn preview_overlay(state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let settings = state.settings.lock().map_err(text)?.clone();
        let name = state
            .store
            .load(&settings.selected_profile)
            .map(|e| e.profile.name)
            .unwrap_or_else(|_| "体感瞄准 · 示例配置".into());
        state.overlay.show(&settings, &name)
    })
    .await
}
#[tauri::command]
async fn workspace(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    background(move || {
        // Loading the catalog can compile many profiles. Keep automatic
        // switching available while reading and retry if membership changed.
        let (profiles, mut warnings, settings) = loop {
            let (before, ids) = {
                let settings = state.settings.lock().map_err(text)?;
                (settings.games.clone(), state.store.profile_ids().map_err(text)?)
            };
            let (profiles, warnings) = state.store.load_profiles(ids);
            let settings = state.settings.lock().map_err(text)?.clone();
            if settings.games == before { break (profiles, warnings, settings); }
        };
        warnings.extend(state.startup_warnings.clone());
        Ok(serde_json::json!({
            "profiles": profiles, "settings": settings,
            "snapshot": state.client.snapshot.lock().unwrap().clone(), "warnings": warnings,
            "data_dir": state.store.root,
        }))
    })
    .await
}
#[tauri::command]
fn snapshot(state: State<'_, AppState>) -> client::Snapshot {
    state.client.snapshot.lock().unwrap().clone()
}
#[derive(Serialize)]
struct SaveResult {
    entry: ProfileEntry,
    applied: bool,
    warning: Option<String>,
}
#[tauri::command]
async fn save_profile(
    state: State<'_, AppState>,
    entry: ProfileEntry,
    expected: Option<ProfileEntry>,
) -> Result<SaveResult, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if let Some(expected) = expected {
            let current = state.store.load(&entry.id).map_err(text)?;
            if serde_json::to_value(current).map_err(text)? != serde_json::to_value(expected).map_err(text)? {
                return Err("Profile changed. Refresh before syncing.".into());
            }
        }
        save_profile_locked(&state, entry)
    })
    .await
}
fn save_profile_locked(state: &AppState, entry: ProfileEntry) -> Result<SaveResult, String> {
    {
        let snapshot = state.client.snapshot.lock().map_err(text)?;
        if snapshot.status.binding_capture {
            return Err("请先结束映射录入，再保存配置".into());
        }
        if snapshot.status.motion.measuring.is_some() {
            return Err("请先结束或取消转角测量，再保存配置".into());
        }
    }
    state.store.save(&entry).map_err(text)?;
    let archive_error = personal::archive(&state.store, &entry.id).err();
    let entry = state.store.load(&entry.id).map_err(text)?;
    let should_apply = active(state)
        && state
            .client
            .snapshot
            .lock()
            .map_err(text)?
            .status
            .profile_id
            .as_deref()
            == Some(&entry.id);
    let warning = if should_apply {
        apply_profile(state, &entry.id).err()
    } else {
        None
    };
    if warning.is_none() {
        let settings = state.settings.lock().unwrap();
        if settings.notifications.saved {
            let label = if settings.language == motion_core::storage::Language::En { "Profile saved" } else { "配置已保存" };
            let _ = state.overlay.show(&settings, &format!("{label} · {}", entry.profile.name));
        }
    }
    Ok(SaveResult {
        applied: should_apply && warning.is_none(),
        entry,
        warning: warning.or_else(||archive_error.map(|e|format!("History unavailable: {e}"))),
    })
}
// Read-only. Use the same parser and embedded templates as profile creation.
#[tauri::command]
fn studio_defaults(target: String) -> Result<(Profile, Settings), String> {
    let source = match target.as_str() {
        "none" => include_str!("../../examples/blank.toml"),
        "dualsense" => include_str!("../../examples/dualsense-passthrough.toml"),
        _ => include_str!("../../examples/native-gamepad.toml"),
    };
    Ok((motion_core::storage::parse_profile(source).map_err(text)?, Settings::default()))
}
#[tauri::command]
async fn create_profile(
    state: State<'_, AppState>,
    name: String,
    template: String,
    game_id: Option<String>,
    new_game_name: Option<String>,
) -> Result<ProfileEntry, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let source = match template.as_str() {
            "gyro" => include_str!("../../examples/gyro-mouse.toml"),
            "keyboard" => include_str!("../../examples/keyboard-mouse.toml"),
            "shooter" => include_str!("../../examples/shooter.toml"),
            "adventure" => include_str!("../../examples/adventure.toml"),
            "gamepad" => include_str!("../../examples/native-gamepad.toml"),
            "dualsense" => include_str!("../../examples/dualsense-passthrough.toml"),
            "gyro-gamepad" => include_str!("../../examples/gyro-gamepad.toml"),
            "cursor" => include_str!("../../examples/cursor.toml"),
            "blank" => include_str!("../../examples/blank.toml"),
            _ => return Err("未知配置模板".into()),
        };
        let mut profile = motion_core::storage::parse_profile(source).map_err(text)?;
        if matches!(template.as_str(), "shooter" | "adventure")
            && state.settings.lock().map_err(text)?.language == motion_core::storage::Language::En
        {
            let labels: serde_json::Value =
                serde_json::from_str(include_str!("../../src/locales/en-game-recording.json"))
                    .map_err(text)?;
            for action in &mut profile.actions {
                if let Some(name) = labels[&action.name].as_str() {
                    action.name = name.into();
                }
            }
        }
        profile.name = name.trim().into();
        game_library::insert_profile(&state, profile, game_id, new_game_name)
    })
    .await
}
#[tauri::command]
async fn preview_jsm(files: Vec<JsmFile>) -> Result<JsmImport, String> {
    background(move || jsm_import::import_files(&files).map_err(text)).await
}
#[tauri::command]
async fn import_jsm(
    state: State<'_, AppState>,
    files: Vec<JsmFile>,
    name: String,
    game_id: Option<String>,
    new_game_name: Option<String>,
) -> Result<ProfileEntry, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let report = jsm_import::import_files(&files).map_err(text)?;
        if report.converted + report.approximate == 0 {
            return Err("没有可迁移的设置，请查看逐行报告".into());
        }
        let mut profile = report.profile;
        profile.name = name.trim().into();
        save_imported_jsm(&state, profile, game_id, new_game_name)
    })
    .await
}

fn save_imported_jsm(state: &AppState, profile: Profile, game_id: Option<String>, new_game_name: Option<String>) -> Result<ProfileEntry, String> {
    // Validate the complete program before touching a live mapping session.
    motion_core::engine::Engine::new(profile.clone()).map_err(text)?;
    let emitting = {
        let snapshot = state.client.snapshot.lock().map_err(text)?;
        if snapshot.status.motion.measuring.is_some() {
            return Err("请先结束转角测量".into());
        }
        if snapshot.status.binding_capture {
            return Err("请先结束映射录入，再保存配置".into());
        }
        snapshot.status.emitting
    };
    if emitting {
        game_library::check_destination(state, game_id.clone(), new_game_name.clone())?;
        state.client.request(Command::Stop)?;
    }
    game_library::insert_profile(state, profile, game_id, new_game_name)
}
#[tauri::command]
async fn set_ui_navigation(
    state: State<'_, AppState>,
    active: bool,
    device_path: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if active {
            let flydigi_input = state.settings.lock().map_err(text)?.flydigi_inputs.get(&device_path.to_ascii_lowercase()).copied().unwrap_or_default();
            state.client.request(Command::Navigate {
                flydigi_input,
                device_path: device_path.clone(),
            })?;
            let mut settings = state.settings.lock().map_err(text)?;
            settings.device_path = device_path;
            state.store.save_settings(&settings).map_err(text)?;
        } else if state
            .client
            .snapshot
            .lock()
            .map_err(text)?
            .status
            .ui_navigation
        {
            state.client.request(Command::Stop)?;
        }
        Ok(())
    })
    .await
}
#[tauri::command]
async fn save_action_map_png(window: tauri::WebviewWindow, filename: String, png: Vec<u8>) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    background(move || {
        if !png.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Invalid PNG image".into());
        }
        let Some(file) = window.dialog().file().set_parent(&window)
            .add_filter("PNG", &["png"]).set_file_name(filename).blocking_save_file()
        else { return Ok(false); };
        let path = file.into_path().map_err(text)?;
        if !path.extension().and_then(|v| v.to_str()).is_some_and(|v| v.eq_ignore_ascii_case("png")) {
            return Err("Please choose a .png filename".into());
        }
        motion_core::storage::atomic_write(&path, &png).map_err(text)?;
        Ok(true)
    }).await
}
#[tauri::command]
async fn delete_profile(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if active(&state)
            && state
                .client
                .snapshot
                .lock()
                .unwrap()
                .status
                .profile_id
                .as_deref()
                == Some(&id)
        {
            return Err("请先停止或切换配置，再删除正在使用的配置".into());
        }
        let path = state.store.profile_path(&id).map_err(text)?;
        let mut current = state.settings.lock().map_err(text)?;
        let mut settings = current.clone();
        settings.forget_profile(&id);
        if current.selected_profile == id {
            let (remaining, _) = state.store.list().map_err(text)?;
            if !remaining.iter().any(|entry| entry.id == settings.selected_profile) {
                let owner = current.games.iter().find(|game| game.contains(&id));
                let candidates = || remaining.iter().filter(|entry| entry.id != id);
                settings.selected_profile = candidates().find(|entry| owner.is_some_and(|game| game.contains(&entry.id)))
                    .or_else(|| candidates().next()).map(|entry| entry.id.clone()).unwrap_or_default();
            }
        }
        state.store.save_settings(&settings).map_err(text)?;
        // First make every index reference safe. Even an interruption here can
        // only leave a recoverable, unassigned profile file.
        if let Err(error) = state.store.delete(&id) {
            if path.exists() {
                if let Err(rollback) = state.store.save_settings(&current) {
                    *current = settings;
                    state.history.lock().unwrap().clear();
                    return Err(format!("{error} ({rollback})"));
                }
            } else {
                *current = settings;
                state.history.lock().unwrap().clear();
            }
            return Err(text(error));
        }
        *current = settings;
        let mut snapshot = state.client.snapshot.lock().map_err(text)?;
        if snapshot.game_selection.as_ref().is_some_and(|(_, profile)| profile == &id) {
            snapshot.game_selection = None;
        }
        drop(snapshot);
        state.history.lock().unwrap().clear();
        Ok(())
    })
    .await
}
#[tauri::command]
async fn save_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    mut settings: Settings,
) -> Result<Settings, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        for target in [&settings.cursor_shown, &settings.cursor_hidden] {
            if let SwitchTarget::Profile(id) = target {
                state.store.load(id).map_err(text)?;
            }
        }
        let rules = settings.effective_shortcut_rules();
        motion_core::shortcut::validate_shortcut_rules(&rules).map_err(text)?;
        let mut validated_targets = std::collections::HashSet::new();
        for rule in &rules {
            if validated_targets.insert(&rule.target) {
                state.store.load(&rule.target).map_err(text)?;
            }
        }
        let mut current = state.settings.lock().map_err(text)?;
        if settings.mouse_display_sync != current.mouse_display_sync && active(&state) {
            return Err("请先停止映射或观察，再调整输出显示同步".into());
        }
        if settings.auto_hide != current.auto_hide
            && active(&state)
        {
            return Err("请先停止映射，再切换自动隐藏设置".into());
        }
        settings.calibrations = current.calibrations.clone();
        settings.motion_calibrations = current.motion_calibrations.clone();
        // Only a successful physical speaker command commits this preference.
        settings.dualsense_speaker_volume = current.dualsense_speaker_volume;
        settings.selected_profile = current.selected_profile.clone();
        settings.device_profiles = current.device_profiles.clone();
        settings.games = current.games.clone();
        if settings.game_detection.desktop_profile != current.game_detection.desktop_profile
            && !settings.game_detection.desktop_profile.is_empty() {
            state.store.load(&settings.game_detection.desktop_profile).map_err(text)?;
        }
        let running = state.client.snapshot.lock().map_err(text)?.status.profile_id.clone();
        let switching_changed = current.switching_history_changed(&settings, running.as_deref());
        settings.device_path = current.device_path.clone();
        settings.validate().map_err(text)?;
        let previous_overlay = current.controller_overlay.clone();
        let overlay_changed = previous_overlay != settings.controller_overlay;
        if overlay_changed {
            // Window creation dispatches to the UI thread. Do not hold the
            // settings mutex while the new WebView reads its initial state.
            drop(current);
            if let Err(error) = controller_overlay::configure(&app, &settings.controller_overlay) {
                let _ = controller_overlay::configure(&app, &previous_overlay);
                return Err(error);
            }
            current = state.settings.lock().map_err(text)?;
            // Calibration events may arrive while the display is being created.
            settings.calibrations = current.calibrations.clone();
            settings.motion_calibrations = current.motion_calibrations.clone();
            settings.selected_profile = current.selected_profile.clone();
            settings.device_profiles = current.device_profiles.clone();
            settings.device_path = current.device_path.clone();
        }
        if let Err(error) = state.store.save_settings(&settings) {
            drop(current);
            if overlay_changed { let _ = controller_overlay::configure(&app, &previous_overlay); }
            return Err(text(error));
        }
        let language_changed = current.language != settings.language;
        *current = settings.clone();
        drop(current);
        if language_changed {
            tray::update_language(&app, settings.language);
        }
        if !settings.overlay_enabled {
            state.overlay.dismiss();
        }
        if switching_changed {
            state.history.lock().unwrap().clear();
        }
        Ok(settings)
    })
    .await
}
#[tauri::command]
async fn hide_target_ready(state: State<'_, AppState>, path: String) -> Result<bool, String> {
    let settings = state.settings.lock().map_err(text)?.clone();
    background(move || Ok(motion_core::visibility::hide_target_ready(
        &path, settings.hiding_for(&path).1, settings.hiding_interfaces(&path),
    ))).await
}

#[tauri::command]
async fn preview_hide_interfaces(state: State<'_, AppState>, path: String) -> Result<motion_core::visibility::InterfacePreview, String> {
    let settings = state.settings.lock().map_err(text)?.clone();
    let container = {
        let snapshot = state.client.snapshot.lock().map_err(text)?;
        // SDL GameInput uses an opaque path and therefore has Unknown origin.
        // The container and physical ancestry are validated by topology::resolve.
        snapshot.status.device.iter().chain(snapshot.devices.iter())
            .filter(|pad| pad.path == path && pad.origin != motion_core::sdl::InputOrigin::Virtual)
            .find_map(|pad| pad.gameinput_container.clone())
    };
    background(move || {
        let target = settings.hide_targets.get(&path.to_lowercase())
            .filter(|id| id.as_str() != "off").map(|id| format!("pad-group:{id}"));
        motion_core::visibility::preview(target.as_deref().unwrap_or(&path), container.as_deref(),
            settings.hiding_interfaces(&path)).map_err(text)
    }).await
}
#[tauri::command]
async fn hide_controller_groups() -> Result<Vec<(String, String)>, String> {
    background(|| Ok(motion_core::visibility::controller_groups())).await
}
#[tauri::command]
async fn start_mapping(
    state: State<'_, AppState>,
    id: String,
    device_path: String,
    emit: bool,
    remember: Option<bool>,
    resume_observation: Option<bool>,
    automatic: Option<(u32, u64, u32)>,
) -> Result<Settings, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if let Some((restart, revision, device)) = automatic {
            let snapshot = state.client.snapshot.lock().map_err(text)?;
            let status = &snapshot.status;
            if !emit || !snapshot.engine_ready || snapshot.game_start_blocked || snapshot.restart_count != restart
                || status.revision != revision || status.emitting || status.ui_navigation
                || !matches!(status.state.as_str(), "idle" | "observing")
                || !snapshot.devices.iter().any(|d| d.path == device_path && d.id == device
                    && d.gamepad && d.open_error.is_none()
                    && d.origin == motion_core::sdl::InputOrigin::Physical)
            {
                return Err("当前输入状态已变化，请重新检测组件。".into());
            }
        }
        let resume = resume_observation.unwrap_or(false);
        if resume {
            let snapshot = state.client.snapshot.lock().map_err(text)?;
            if emit || snapshot.status.state != "idle" || snapshot.status.ui_navigation {
                return Err("当前输入状态已变化，请重新检测组件。".into());
            }
        }
        let entry = state.store.load(&id).map_err(text)?;
        let runtime_settings = state.settings.lock().unwrap().clone();
        start_entry(&state, entry, &runtime_settings, &device_path, emit)?;
        if resume {
            return Ok(runtime_settings);
        }
        record_profile_use(&state, remember.unwrap_or(true).then_some(id.as_str()), Some(device_path))
    })
    .await
}

// Callers hold operations and have already checked the input selection.
fn start_entry(state: &AppState, entry: ProfileEntry, settings: &Settings, path: &str, emit: bool) -> Result<(), String> {
    let (auto_hide, hide_target) = settings.hiding_for(path);
    let steam_selected = {
        let snapshot = state.client.snapshot.lock().map_err(text)?;
        snapshot.status.device.iter().chain(&snapshot.devices).any(|device|
            device.path.eq_ignore_ascii_case(path) && motion_core::sdl::steam::supported(device))
    };
    state.client.request(Command::Start {
        config: Box::new(RunConfig {
            dualsense_speaker_volume: settings.dualsense_speaker_volume,
            steam_controller: steam_selected && plugins::enabled(&state.store.root, "steamcontroller"),
            flydigi_input: settings.flydigi_inputs.get(&path.to_ascii_lowercase()).copied().unwrap_or_default(),
            profile_file: state.store.profile_path(&entry.id).map_err(text)?,
            profile_id: entry.id,
            profile: entry.profile,
            device_path: path.into(),
            emit,
            auto_hide,
            hide_target: hide_target.map(str::to_owned),
            hide_interfaces: settings.hiding_interfaces(path).to_vec(),
            mouse_display_sync: settings.mouse_display_sync,
            io_rates: settings.io_rates,
            bias: settings.calibrations.get(path).copied().unwrap_or_default(),
            sensor_calibration: settings.motion_calibrations.get(path).cloned().unwrap_or_default(),
        }),
    })
}
#[tauri::command]
async fn activate_profile(state: State<'_, AppState>, id: String, already_applied: Option<bool>) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        state.store.load(&id).map_err(text)?;
        if active(&state) {
            let changed = state
                .client
                .snapshot
                .lock()
                .unwrap()
                .status
                .profile_id
                .as_deref()
                != Some(id.as_str());
            if changed || !already_applied.unwrap_or(false) {
                apply_profile(&state, &id)?;
            }
            if changed {
                notify_profile(&state, &id);
            }
        }
        record_profile_use(&state, Some(&id), None).map(|_| ())
    })
    .await
}
#[tauri::command]
async fn set_binding_capture(state: State<'_, AppState>, active: bool) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        state.client.request(Command::SetBindingCapture { active })
    })
    .await
}
#[tauri::command]
async fn flydigi_preview(
    window: tauri::WebviewWindow, state: State<'_, AppState>, device_id:u32, expected_revision:u64, session:u64, begin:bool,
    preview: Option<motion_core::haptics::flydigi::Preview>,
) -> Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if preview.is_some() && (!window.is_visible().map_err(text)? || window.is_minimized().map_err(text)?
            || !plugins::enabled(&state.store.root, "flydigi")) { return Err("Flydigi preview unavailable".into()); }
        state.client.request(Command::FlydigiPreview {device_id,expected_revision,session,begin,preview})
    }).await
}
#[tauri::command]
async fn trigger_preview(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    expected_revision: u64,
    session: u64,
    begin: bool,
    preview: Option<Box<motion_core::adaptive::Preview>>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if preview.is_some() && (!window.is_visible().map_err(text)? || window.is_minimized().map_err(text)?) {
            return Err("请先显示主窗口。".into());
        }
        state.client.request(Command::TriggerPreview {
            begin,
            expected_revision,
            session,
            preview,
        })
    })
    .await
}
#[tauri::command]
async fn haptic_probe(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    expected_revision: u64,
    session: u64,
    preview: Option<motion_core::haptics::probe::Effect>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if preview.is_some() && (!window.is_visible().map_err(text)? || window.is_minimized().map_err(text)?) {
            return Err("请先显示主窗口。".into());
        }
        state.client.request(Command::HapticProbe {
            expected_revision,
            session,
            preview,
        })
    })
    .await
}
#[tauri::command]
fn training_frame(state: State<'_, AppState>) -> Option<motion_core::protocol::TrainingView> {
    state.client.snapshot.lock().ok()?.status.training.clone()
}
#[tauri::command]
async fn record_practice(
    state: State<'_, AppState>,
    token: u64,
    gyro: motion_core::profile::Gyro,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let reference = practice::reference(gyro)?;
        state.client.practice.lock().map_err(text)?.take();
        state
            .client
            .request(Command::RecordPractice { token, reference })
    })
    .await
}
#[tauri::command]
fn practice_result(state: State<'_, AppState>, token: u64) -> Option<serde_json::Value> {
    let mut slot = state.client.practice.lock().ok()?;
    if slot.as_ref()?.0 != token {
        return None;
    }
    slot.take().map(|(_, result)| result)
}
#[tauri::command]
async fn training_view(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    token: u64,
    revision: u64,
    configuration: Option<Box<Profile>>,
    route: Option<practice::Route>,
) -> Result<(), String> {
    if window.label() != "main" || (configuration.is_some() && !plugins::enabled(&state.store.root, "training")) {
        return Err("Training plugin unavailable".into());
    }
    let state = state.inner().clone();
    background(move || {
        let profile = match (configuration, route) {
            (Some(source), Some(route)) => Some(route.prepare(source)?),
            (configuration, None) => configuration,
            (None, Some(_)) => return Err("Missing practice profile".into()),
        };
        state.client.request(Command::Train {
            token,
            revision,
            profile,
        })
    })
    .await
}
#[tauri::command]
async fn engine_action(state: State<'_, AppState>, action: String) -> Result<(), String> {
    let state = state.inner().clone();
    if matches!(action.as_str(), "stop" | "recover_dualsense") { state.game_ui.stop(); }
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        match action.as_str() {
            "stop" => state.client.request(Command::Stop),
            "pause_mapping" | "resume_mapping" => {
                if state.curve_scan.active() || state.game_calibration.is_open() {
                    return Err("Studio busy".into());
                }
                state.client.request(if action == "pause_mapping" {
                    Command::PauseMapping
                } else { Command::ResumeMapping })
            }
            "recover_dualsense" => {
                if state.curve_scan.active() || state.game_calibration.is_open() {
                    return Err("Studio busy".into());
                }
                state.client.request(Command::RecoverDualSense)
            }
            "pause_observation" => {
                let snapshot = state.client.snapshot.lock().map_err(text)?;
                let status = &snapshot.status;
                if status.state != "observing" || status.emitting || status.binding_capture || status.ui_navigation {
                    return Err("当前输入状态已变化，请重新检测组件。".into());
                }
                drop(snapshot);
                state.client.request(Command::Stop)
            }
            "watch_signals" => {
                if !plugins::enabled(&state.store.root, "lab") {
                    return Err("Controller Lab plugin unavailable".into());
                }
                state.client.request(Command::WatchSignals)
            }
            "watch_output" => state.client.request(Command::WatchOutput),
            "scan" => state.client.request(Command::Scan),
            "calibrate" => state.client.request(Command::Calibrate),
            "recover" => state.client.restart(),
            _ => Err("未知引擎操作".into()),
        }
    })
    .await
}
#[tauri::command]
fn set_shortcut_capture(state: State<'_, AppState>, active: bool) -> Result<(), String> {
    update_shortcut_capture(&state, active)
}
fn update_shortcut_capture(state: &AppState, active: bool) -> Result<(), String> {
    let mut until = state.shortcut_capture_until.lock().map_err(text)?;
    let now = std::time::Instant::now();
    let was_active = until.is_some_and(|time| now < time);
    *until = active.then(|| now + std::time::Duration::from_secs(5));
    if active != was_active {
        state
            .switch_input_revision
            .fetch_add(1, std::sync::atomic::Ordering::Release);
    }
    Ok(())
}
#[tauri::command]
async fn motion_action(
    state: State<'_, AppState>,
    action: String,
    axis: Option<usize>,
    positive: Option<bool>,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let command = match action.as_str() {
            "reset_pose" => Command::ResetPose,
            "reset_filters" => Command::ResetFilters,
            "calibrate_face" => Command::CalibrateFace {
                axis: axis.ok_or("缺少校准轴")?,
                positive: positive.ok_or("缺少校准方向")?,
            },
            _ => return Err("未知体感操作".into()),
        };
        state.client.request(command)
    })
    .await
}
#[tauri::command]
async fn preview_motion_filter(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    filter: motion_core::custom_filters::FilterConfig,
    signal: motion_core::custom_filters::PreviewSignal,
) -> Result<motion_core::custom_filters::PreviewReport, String> {
    if window.label() != "main" || !plugins::enabled(&state.store.root, "filters") {
        return Err("Filter Lab plugin unavailable".into());
    }
    background(move || motion_core::custom_filters::preview(filter, signal).map_err(text)).await
}
#[tauri::command]
async fn preview_motion_stability(
    gyro: motion_core::profile::Gyro,
    sensor_noise: Option<f32>,
) -> Result<motion_core::motion::stability_preview::StabilityPreview, String> {
    background(move || {
        motion_core::motion::stability_preview::preview(&gyro, sensor_noise).map_err(text)
    })
    .await
}
#[tauri::command]
async fn preview_gyro_acceleration(
    acceleration: motion_core::profile::GyroAcceleration,
    jsm: Option<bool>,
) -> Result<Vec<[f32; 3]>, String> {
    background(move || {
        use motion_core::motion::stability_preview;
        if jsm == Some(true) { stability_preview::jsm_acceleration(&acceleration) }
        else { stability_preview::acceleration(&acceleration) }.map_err(text)
    })
    .await
}
#[tauri::command]
fn preview_stick_mouse_response(exponent: f32) -> Result<Vec<[f32; 2]>, String> {
    if !(1.0..=4.0).contains(&exponent) {
        return Err("摇杆鼠标参数无效".into());
    }
    Ok(motion_core::profile::StickMouse { exponent, ..Default::default() }.response_table())
}
#[tauri::command]
async fn preview_right_stick_curve(
    curve: motion_core::stick_response::RightStickCurve,
    target_percent: f32,
) -> Result<(Vec<[f32; 3]>, f32), String> {
    curve.preview(target_percent).map_err(text)
}
#[tauri::command]
async fn split_bezier_curve(
    points: Vec<[f32; 2]>,
    travel: f32,
    domain: motion_core::bezier::Domain,
) -> Result<(Vec<[f32; 2]>, usize), String> {
    motion_core::bezier::split(points, travel, domain).map_err(text)
}
#[tauri::command]
fn preview_bezier_travel(points: Vec<[f32; 2]>, target_percent: f32) -> Result<f32, String> {
    motion_core::bezier::Domain::Game.validate(&points).map_err(text)?;
    Ok(100. * motion_core::bezier::sample(&points, target_percent / 100., 1))
}
#[tauri::command]
fn preview_stick_radii(square: f32) -> Vec<f32> {
    motion_core::stick_curves::preview_stick_radii(square)
}
#[tauri::command]
fn preview_stick_zones(
    zones: motion_core::profile::StickZones,
    input: motion_core::controller_input::InputConfig,
    deadzones: [f32; 2],
    axes: [f32; 4],
    previous: [motion_core::profile::StickRegion; 2],
    curves: Option<motion_core::stick_curves::StickCurves>,
) -> Result<[motion_core::engine::ZonePreview; 2], String> {
    let curves = curves.unwrap_or_default();
    curves.validate().map_err(|e| e.to_string())?;
    Ok(motion_core::engine::preview_stick_zones(&zones, &input, deadzones, axes, previous, &curves))
}
#[tauri::command]
fn preview_flick(
    flick: motion_core::motion_config::Flick,
    point: [f32; 2],
    inner: f32,
    center: [f32; 2],
    radial: Vec<f32>,
    stick_dps: Option<f32>,
    square: Option<f32>,
) -> motion_core::engine::FlickPreview {
    motion_core::engine::preview_shaped_flick(&flick, point, inner, center, &radial, stick_dps, square.unwrap_or_default())
}
#[tauri::command]
async fn preview_flick_release(strength: f32) -> Result<Vec<[f32; 3]>, String> {
    background(move || {
        motion_core::motion::stability_preview::flick_release(strength).map_err(text)
    })
    .await
}
#[tauri::command]
async fn save_sensor_calibration(
    state: State<'_, AppState>,
    device_path: String,
    calibration: motion_core::motion_config::SensorCalibration,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        calibration.validate().map_err(text)?;
        if device_path.trim().is_empty() {
            return Err("请先选择设备".into());
        }
        let (device_in_session, waiting_for_device) = {
            let snapshot = state.client.snapshot.lock().map_err(text)?;
            let status = &snapshot.status;
            let has_session = snapshot.engine_ready
                && !status.ui_navigation
                && !matches!(status.state.as_str(), "idle" | "faulted");
            (
                has_session && status.device.as_ref().is_some_and(|d| d.path == device_path),
                has_session
                    && status.device.is_none()
                    && matches!(status.state.as_str(), "waiting" | "preparing_output"),
            )
        };
        let session_waits_for_this_device = waiting_for_device
            && state.settings.lock().map_err(text)?.device_path == device_path;
        if device_in_session || session_waits_for_this_device {
            state.client.request(Command::SetSensorCalibration {
                calibration: Box::new(calibration),
            })
        } else {
            let mut settings = state.settings.lock().map_err(text)?;
            settings
                .motion_calibrations
                .insert(device_path, calibration);
            state.store.save_settings(&settings).map_err(text)
        }
    })
    .await
}
#[tauri::command]
async fn restore_backup(app: tauri::AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if id == "settings" {
            if active(&state) {
                return Err("请先停止映射或观察，再恢复本机设置备份".into());
            }
            let settings = state.store.restore_settings().map_err(text)?;
            if !settings.overlay_enabled {
                state.overlay.dismiss();
            }
            *state.settings.lock().unwrap() = settings.clone();
            controller_overlay::configure(&app, &settings.controller_overlay)?;
        } else {
            state.store.restore_backup(&id).map_err(text)?;
        }
        Ok(())
    })
    .await
}
#[tauri::command]
async fn component_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<components::ComponentsStatus, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let visibility = state.client.snapshot.lock().map_err(text)?.status.visibility.clone();
        components::get_status(&app, &visibility)
    })
    .await
}
#[tauri::command]
async fn repair_hidhide(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    authorize_only: Option<bool>,
) -> Result<components::HidHideRepairResult, String> {
    if window.label() != "main" {
        return Err("请在主窗口的「输出与隐藏」中修复 HidHide。".into());
    }
    let app = window.app_handle().clone();
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if active(&state)
            || state.client.snapshot.lock().map_err(text)?.status.visibility.requested
        {
            return Err("请先停止映射或观察，再修复 HidHide。".into());
        }
        prepare_maintenance(&state)?;
        components::repair_hidhide(&app, &state, authorize_only.unwrap_or(false))
    })
    .await
}
#[tauri::command]
async fn component_action(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    action: String,
    device_id: String,
    xinput: bool,
) -> Result<components::ComponentsStatus, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let status = state.client.snapshot.lock().map_err(text)?.status.clone();
        if status.visibility.requested
            || (action != "restore" && status.visibility.active)
            || (action == "restore" && active(&state))
        {
            return Err("请先停止映射，再手动修改或恢复隐藏规则".into());
        }
        if action == "restore" {
            state.client.request(Command::RecoverVisibility)?;
        }
        components::manage(&app, &action, &device_id, xinput)
    })
    .await
}
fn prepare_maintenance(state: &AppState) -> Result<(),String> {
    if state.client.snapshot.lock().map_err(text)?.engine_ready {
        state.client.request(Command::PrepareMaintenance)?;
    }
    Ok(())
}

#[tauri::command]
async fn install_components(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    kinds: Vec<component_removal::Component>,
    repair: bool,
    progress: tauri::ipc::Channel<motion_core::hidmaestro::maintenance::Progress>,
) -> Result<installers::InstallResult, String> {
    if window.label() != "main" {
        return Err("请在主窗口的「输出与隐藏」中操作。".into());
    }
    let app = window.app_handle().clone();
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if active(&state) {
            return Err("请先停止映射或观察，再安装组件。".into());
        }
        prepare_maintenance(&state)?;
        installers::install(&app, &kinds, repair, |event| { let _=progress.send(event); })
    })
    .await
}
#[tauri::command]
async fn uninstall_component(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    kind: component_removal::Component,
    method: component_removal::RemovalMethod,
) -> Result<installers::InstallResult, String> {
    if window.label() != "main" {
        return Err("请在主窗口的「输出与隐藏」中卸载驱动。".into());
    }
    let app = window.app_handle().clone();
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        if active(&state) {
            return Err("请先停止映射或观察，再卸载组件。".into());
        }
        prepare_maintenance(&state)?;
        component_removal::uninstall(&app, &state, kind, method)
    }).await
}
#[tauri::command]
async fn open_location(state: State<'_, AppState>, kind: String) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || match kind.as_str() {
        "profiles" => open::that(state.store.root.join("profiles")).map_err(text),
        "data" => open::that(state.store.root).map_err(text),
        "community" => {
            open::that("https://github.com/hotuns/MotionStudio/tree/main/community-configs")
                .map_err(text)
        }
        value if value.starts_with("guide:") => {
            // Only a chapter fragment can come from the renderer, never the destination.
            let topic = &value["guide:".len()..];
            if topic.is_empty() || topic.len() > 48
                || !topic.bytes().all(|c| c.is_ascii_lowercase() || c == b'-')
            {
                return Err("未知位置".into());
            }
            let root = include_str!("../sealos-release-url.txt").trim()
                .strip_suffix("/releases").ok_or("未知位置")?;
            open::that(format!("{root}/index.html#guide/{topic}")).map_err(text)
        }
        "releases" => open::that("https://github.com/hotuns/MotionStudio/releases").map_err(text),
        "usbip" => open::that("https://github.com/vadimgrn/usbip-win2#readme").map_err(text),
        "bluetooth" => open::that("ms-settings:bluetooth").map_err(text),
        "hidhide" | "gamepads" => components::open_tool(&kind),
        _ => Err("未知位置".into()),
    })
    .await
}
#[tauri::command]
async fn export_diagnostics(state: State<'_, AppState>, path: PathBuf) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        if path.extension().and_then(|s|s.to_str()) != Some("json") { return Err("请保存为 JSON".into()); }
        let mut report = serde_json::json!({"version":env!("CARGO_PKG_VERSION"),"snapshot":state.client.diagnostic_snapshot(),
            "long_run":state.client.history.export()});
        if let Some(summary) = state.client.stick_trace.lock().map_err(text)?.summary() {
            report["stick_precision"] = serde_json::to_value(summary).map_err(text)?;
        }
        motion_core::storage::atomic_write(&path, &serde_json::to_vec_pretty(&report).map_err(text)?).map_err(text)
    }).await
}
static INSTANCE_MUTEX: std::sync::atomic::AtomicPtr<std::ffi::c_void> =
    std::sync::atomic::AtomicPtr::new(std::ptr::null_mut());

pub fn release_instance_mutex() {
    let handle = INSTANCE_MUTEX.swap(std::ptr::null_mut(), std::sync::atomic::Ordering::SeqCst);
    if !handle.is_null() {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(handle);
        }
    }
}

fn main() {
    if let Some(code) = uninstall::dispatch() {
        std::process::exit(code);
    }
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS},
        System::Threading::CreateMutexW,
    };
    let name: Vec<u16> = "Local\\MotionStudioUI"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let instance = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
    if instance.is_null() {
        return;
    }
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        tray::notify_running_instance();
        if let Some(path) = config_open::launch_file() {
            config_open::forward(&path);
        }
        unsafe {
            CloseHandle(instance);
        }
        return;
    }
    INSTANCE_MUTEX.store(instance, std::sync::atomic::Ordering::SeqCst);
    let startup = || -> anyhow::Result<_> {
        let layout = distribution::detect()?;
        let next = layout.redirect(&std::env::current_exe()?)?;
        if next.is_none() {
            backups::finish_restore(&layout)?;
            layout.initialize()?;
        }
        Ok((layout, next))
    };
    let (layout,next) = match startup() {
        Ok(result) => result,
        Err(e) => { distribution::show_error(&e); return; }
    };
    if let Some(next) = next {
        unsafe { CloseHandle(instance); }
        if let Err(e) = std::process::Command::new(next).args(std::env::args_os().skip(1)).spawn() {
            let _ = layout.rollback();
            distribution::show_error(&e.into());
        }
        return;
    }
    let mut context = tauri::generate_context!();
    let launch_file = config_open::launch_file();
    let tray_start = launch_file.is_none() && std::env::args_os().skip(1).any(|arg| arg == "--tray");
    if tray_start {
        if let Some(main) = context.config_mut().app.windows.iter_mut().find(|w| w.label=="main") {
            main.visible = false;
        }
    }
    let portable_restart = updates::PortableRestart::default();
    let app = tauri::Builder::default()
        .manage(layout)
        .manage(config_open::Pending::new(launch_file))
        .manage(plugins::PluginManager::default())
        .manage(user_plugins::UserPlugins::default())
        .register_uri_scheme_protocol("ms-plugin", plugins::serve)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::new(portable_restart.clone()))
        .manage(obs_overlay::RecordingSource::default())
        .manage(output_probe::Monitor::default())
        .setup(move |app| {
            let handle = app.handle().clone();
            let root = runtime::runtime_dir(&handle).map_err(anyhow::Error::msg)?;
            {
                let layout = handle.state::<distribution::Layout>();
                if !layout.portable && !layout.development && layout.data.is_none() {
                    backups::Archive::installed(&root).finish()?;
                }
            }
            let store = Store::open(root)?;
            let mut warnings = vec![];
            if let Err(error) = store.recover_game_import() {
                warnings.push(error.to_string());
            }
            let settings = match store.settings() {
                Ok(settings) => settings,
                Err(error) => {
                    warnings.push(error.to_string());
                    Settings::default()
                }
            };
            if let Err(error) = tray::install(&handle, settings.language) {
                warnings.push(format!("Motion Studio tray: {error}"));
                if tray_start {
                    if let Some(main) = handle.get_webview_window("main") { let _ = main.show(); }
                }
            }
            if let Err(error) = tray::listen_for_launch(handle.clone()) {
                warnings.push(format!("Motion Studio reopen: {error}"));
            }
            config_open::listen(handle.clone());
            if let Err(error) = plugins::provision_bundled(&store.root) {
                warnings.push(format!("Plugins: {error}"));
            }
            let client = Client::new(handle);
            let state = AppState {
                client: client.clone(),
                dualsense_plugin: Arc::new(std::sync::atomic::AtomicBool::new(plugins::enabled(&store.root, "dualsense"))),
                store,
                settings: Arc::new(Mutex::new(settings)),
                overlay: overlay::Overlay::start(),
                crosshair: crosshair::Display::start(&client),
                overlay_plugin: Default::default(),
                game_calibration: game_calibration::CalibrationWindow::default(),
                curve_scan: curve_scan::Scanner::default(),
                history: Arc::new(Mutex::new(SwitchHistory::default())),
                operations: Arc::new(Mutex::new(())),
                shortcut_capture_until: Arc::new(Mutex::new(None)),
                switch_input_revision: Arc::new(std::sync::atomic::AtomicU64::new(0)),
                game_ui: Default::default(),
                startup_warnings: warnings,
            };
            app.manage(state.clone());
            app.manage(binding_window::BindingWindows::default());
            app.manage(quick::Editing::default());
            if let Err(error) = client.spawn() {
                client.log(error.clone());
                client.snapshot.lock().unwrap().status.message = error;
            }
            client.monitor();
            let overlay_app = app.handle().clone();
            let overlay_state = state.clone();
            tauri::async_runtime::spawn_blocking(move || {
                // Serialize startup with a user immediately changing the option.
                let _operation = overlay_state.operations.lock().unwrap();
                controller_overlay::refresh_plugin(&overlay_app, &overlay_state);
            });
            policy::start(state, app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                state.curve_scan.cancel();
                let (to_tray, language) = state.settings.lock()
                    .map(|s| (s.close_to_tray, s.language))
                    .unwrap_or_default();
                // Never leave the user with an invisible app if tray creation failed.
                if to_tray && window.try_state::<tray::TrayMenu>().is_some() && window.hide().is_ok() {
                    api.prevent_close();
                    // WebView visibility events can be delayed until the window reopens.
                    let state = window.state::<AppState>().inner().clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let Ok(_lock) = state.operations.lock() else { return };
                        let probe = state.client.snapshot.lock().unwrap().status.haptic_probe.clone();
                        if let Some(p) = probe.filter(|p| p.running) {
                            if let Err(error) = state.client.request(Command::HapticProbe {
                                expected_revision: p.revision, session: p.session, preview: None,
                            }) { state.client.log(error); }
                        }
                    });
                } else if window.state::<quick::Editing>().blocked() && !tray::confirm_exit(window, language) {
                    api.prevent_close();
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<AppState>().curve_scan.cancel();
                window.state::<AppState>().crosshair.close();
                for label in [binding_window::LABEL, game_calibration::LABEL, controller_overlay::LABEL,quick::MAP,quick::TUNE] {
                    if let Some(floating) = window.get_window(label) {
                        let _ = floating.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            quick::editing_draft,
            quick::quick_view,
            quick::quick_save,
            quick::close_quick,
            tray::sync_tray,
            tray::restore_main,
            set_binding_capture,
            binding_window::open_binding_window,
            binding_window::binding_window_state,
            binding_window::update_binding_window,
            binding_window::show_binding_window,
            binding_window::batch_capture,
            game_calibration::open_calibration_window,
            curve_scan::start_curve_scan,
            curve_scan::curve_scan_status,
            curve_scan::cancel_curve_scan,
            integration::system_integration,
            plugins::plugin_manager,
            plugins::dualsense_audio,
            plugins::dualsense_bt_audio,
            plugins::dualsense_output,
            user_plugins::user_plugin,
            user_plugins::user_plugin_sample,
            user_plugins::ai_text,
            user_plugins::filter_library,
            updates::check_studio_update,
            updates::download_studio_update,
            updates::install_studio_update,
            update_notice,
            controller_overlay::notification_displays,
            preview_overlay,
            controller_overlay::controller_overlay_state,
            controller_overlay::controller_overlay_displays,
            controller_overlay::controller_overlay_ready,
            obs_overlay::obs_source_info,
            workspace,
            snapshot,
            save_profile,
            studio_defaults,
            create_profile,
            cloud_share::cloud_share,
            profile_share::copy_profile_code,
            profile_share::copy_community_code,
            profile_share::read_profile_code,
            profile_share::preview_shared_profile,
            profile_share::import_shared_profile,
            game_share::copy_game_code,
            game_share::preview_shared_game,
            game_share::import_shared_game,
            profile_share::read_config_file,
            config_open::take_config_files,
            game_library::edit_game_library,
            game_windows::list_game_windows,
            game_windows::choose_game_executable,
            game_policy::game_switch_context,
            game_library::duplicate_profile,
            preview_jsm,
            import_jsm,
            set_ui_navigation,
            import_files::read_import_file,
            save_action_map_png,
            delete_profile,
            save_settings,
            hide_target_ready,
            preview_hide_interfaces,
            hide_controller_groups,
            output_probe::output_probe,
            start_mapping,
            activate_profile,
            trigger_preview,
            flydigi_preview,
            haptic_probe,
            personal::personal_read,
            personal::personal_write,
            personal::profile_history,
            record_practice,
            practice_result,
            training_frame,
            training_view,
            engine_action,
            stick_precision::set_stick_precision,
            stick_precision::read_stick_precision,
            stick_precision::export_stick_precision,
            set_shortcut_capture,
            motion_action,
            preview_motion_filter,
            preview_motion_stability,
            preview_gyro_acceleration,
            preview_stick_mouse_response,
            preview_right_stick_curve,
            split_bezier_curve,
            preview_bezier_travel,
            preview_flick_release,
            preview_stick_zones,
            preview_stick_radii,
            preview_flick,
            save_sensor_calibration,
            restore_backup,
            component_status,
            repair_hidhide,
            component_action,
            install_components,
            uninstall_component,
            open_location,
            export_diagnostics
        ])
        .build(context)
        .expect("Motion Studio startup failed");
    let exit_code = app.run_return(|app, event| {
        if let tauri::RunEvent::Exit = event {
            app.state::<obs_overlay::RecordingSource>().stop();
            app.state::<AppState>().overlay.shutdown();
            app.state::<AppState>().client.shutdown();
        }
    });
    unsafe {
        CloseHandle(instance);
    }
    // Wait until both the engine and single-instance guard are released.
    if let Some(executable) = portable_restart.lock().unwrap().take() {
        let folder = executable.parent().unwrap_or_else(|| Path::new("."));
        // Preserve relative data-directory overrides across the handoff.
        if std::process::Command::new(&executable).spawn().is_err() {
            let _ = open::that(folder);
        }
    }
    std::process::exit(exit_code);
}
