#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod binding_window;
mod client;
mod component_removal;
mod components;
mod controller_overlay;
mod game_calibration;
mod game_library;
mod game_share;
mod hid_inventory;
mod import_files;
mod installers;
mod obs_overlay;
mod overlay;
mod policy;
mod profile_share;
mod runtime;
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
    pub startup_warnings: Vec<String>,
    pub overlay: overlay::Overlay,
    pub game_calibration: game_calibration::CalibrationWindow,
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
    Ok(next)
}

pub fn apply_profile(state: &AppState, id: &str) -> Result<(), String> {
    let entry = state.store.load(id).map_err(text)?;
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
        if let Err(error) = state.overlay.show(&settings, &entry.profile.name) {
            state.client.log(error);
        }
    }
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
) -> Result<SaveResult, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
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
    Ok(SaveResult {
        applied: should_apply && warning.is_none(),
        entry,
        warning,
    })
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
async fn import_profile(
    state: State<'_, AppState>,
    content: String,
    game_id: Option<String>,
    new_game_name: Option<String>,
) -> Result<ProfileEntry, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let profile = motion_core::storage::parse_profile(&content).map_err(text)?;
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
            state.client.request(Command::Navigate {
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
async fn export_profile(
    state: State<'_, AppState>,
    id: String,
    path: PathBuf,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let entry = state.store.load(&id).map_err(text)?;
        if path.extension().and_then(|x| x.to_str()) != Some("toml") {
            return Err("请保存为 .toml 文件".into());
        }
        let content = toml::to_string_pretty(&entry.profile).map_err(text)?;
        let settings = state.settings.lock().map_err(text)?;
        let game = settings.games.iter().find(|game| game.contains(&id));
        let portable = profile_share::with_game_name(content, game.map(|game| game.name.as_str())).map_err(text)?;
        motion_core::storage::atomic_write(&path, portable.as_bytes()).map_err(text)
    })
    .await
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
        settings.selected_profile = current.selected_profile.clone();
        settings.device_profiles = current.device_profiles.clone();
        settings.games = current.games.clone();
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
async fn hide_target_ready(path: String, target: Option<String>) -> Result<bool, String> {
    background(move || Ok(motion_core::visibility::hide_target_ready(&path, target.as_deref()))).await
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
) -> Result<Settings, String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        let resume = resume_observation.unwrap_or(false);
        if resume {
            let snapshot = state.client.snapshot.lock().map_err(text)?;
            if emit || snapshot.status.state != "idle" || snapshot.status.ui_navigation {
                return Err("当前输入状态已变化，请重新检测组件。".into());
            }
        }
        let entry = state.store.load(&id).map_err(text)?;
        let bias = state
            .settings
            .lock()
            .unwrap()
            .calibrations
            .get(&device_path)
            .copied()
            .unwrap_or([0.0; 3]);
        let sensor_calibration = state
            .settings
            .lock()
            .unwrap()
            .motion_calibrations
            .get(&device_path)
            .cloned()
            .unwrap_or_default();
        let runtime_settings = state.settings.lock().unwrap().clone();
        let hide_target = runtime_settings.hide_targets.get(&device_path.to_lowercase()).cloned();
        state.client.request(Command::Start {
            config: Box::new(RunConfig {
                profile_id: id.clone(),
                profile: entry.profile,
                profile_file: state.store.profile_path(&id).map_err(text)?,
                device_path: device_path.clone(),
                emit,
                auto_hide: runtime_settings.auto_hide && hide_target.as_deref()!=Some("off"),
                hide_target: hide_target.filter(|id| id!="off"),
                mouse_display_sync: runtime_settings.mouse_display_sync,
                io_rates: runtime_settings.io_rates,
                bias,
                sensor_calibration,
            }),
        })?;
        if resume {
            return Ok(runtime_settings);
        }
        record_profile_use(&state, remember.unwrap_or(true).then_some(id.as_str()), Some(device_path))
    })
    .await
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
async fn engine_action(state: State<'_, AppState>, action: String) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _lock = state.operations.lock().map_err(text)?;
        match action.as_str() {
            "stop" => state.client.request(Command::Stop),
            "pause_observation" => {
                let snapshot = state.client.snapshot.lock().map_err(text)?;
                let status = &snapshot.status;
                if status.state != "observing" || status.emitting || status.binding_capture || status.ui_navigation {
                    return Err("当前输入状态已变化，请重新检测组件。".into());
                }
                drop(snapshot);
                state.client.request(Command::Stop)
            }
            "watch_signals" => state.client.request(Command::WatchSignals),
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
    filter: motion_core::custom_filters::FilterConfig,
    signal: motion_core::custom_filters::PreviewSignal,
) -> Result<motion_core::custom_filters::PreviewReport, String> {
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
fn preview_flick(
    flick: motion_core::motion_config::Flick,
    point: [f32; 2],
    inner: f32,
    center: [f32; 2],
    radial: Vec<f32>,
    stick_dps: Option<f32>,
) -> motion_core::engine::FlickPreview {
    motion_core::engine::preview_flick(&flick, point, inner, center, &radial, stick_dps)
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
) -> Result<components::HidHideRepairResult, String> {
    if window.label() != "main" {
        return Err("请在主窗口的组件管理中修复 HidHide。".into());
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
        components::repair_hidhide(&app, &state)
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
        return Err("请在主窗口的组件管理中操作。".into());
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
        return Err("请在主窗口的组件管理中卸载驱动。".into());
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
        "releases" => open::that("https://github.com/hotuns/MotionStudio/releases").map_err(text),
        "usbip" => open::that("https://github.com/vadimgrn/usbip-win2#readme").map_err(text),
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
        let mut report = serde_json::json!({"version":env!("CARGO_PKG_VERSION"),"snapshot":state.client.diagnostic_snapshot()});
        if let Some(summary) = state.client.stick_trace.lock().map_err(text)?.summary() {
            report["stick_precision"] = serde_json::to_value(summary).map_err(text)?;
        }
        motion_core::storage::atomic_write(&path, &serde_json::to_vec_pretty(&report).map_err(text)?).map_err(text)
    }).await
}
fn main() {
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
        unsafe {
            CloseHandle(instance);
        }
        return;
    }
    let portable_restart = updates::PortableRestart::default();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::new(portable_restart.clone()))
        .manage(obs_overlay::RecordingSource::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let root = runtime::runtime_dir(&handle).map_err(anyhow::Error::msg)?;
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
            }
            if let Err(error) = tray::listen_for_launch(handle.clone()) {
                warnings.push(format!("Motion Studio reopen: {error}"));
            }
            let client = Client::new(handle);
            let state = AppState {
                client: client.clone(),
                store,
                settings: Arc::new(Mutex::new(settings)),
                overlay: overlay::Overlay::start(),
                game_calibration: game_calibration::CalibrationWindow::default(),
                history: Arc::new(Mutex::new(SwitchHistory::default())),
                operations: Arc::new(Mutex::new(())),
                shortcut_capture_until: Arc::new(Mutex::new(None)),
                switch_input_revision: Arc::new(std::sync::atomic::AtomicU64::new(0)),
                startup_warnings: warnings,
            };
            app.manage(state.clone());
            app.manage(binding_window::BindingWindows::default());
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
                let settings = overlay_state.settings.lock().unwrap().controller_overlay.clone();
                if let Err(error) = controller_overlay::configure(&overlay_app, &settings) {
                    overlay_state.client.log(error);
                }
            });
            policy::start(state, app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Never leave the user with an invisible app if tray creation failed.
                if window.try_state::<tray::TrayMenu>().is_some() && window.hide().is_ok() {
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
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                for label in [binding_window::LABEL, game_calibration::LABEL, controller_overlay::LABEL] {
                    if let Some(floating) = window.get_window(label) {
                        let _ = floating.destroy();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            tray::sync_tray,
            tray::restore_main,
            set_binding_capture,
            binding_window::open_binding_window,
            binding_window::binding_window_state,
            binding_window::update_binding_window,
            binding_window::show_binding_window,
            binding_window::batch_capture,
            game_calibration::open_calibration_window,
            updates::check_studio_update,
            updates::download_studio_update,
            updates::install_studio_update,
            preview_overlay,
            controller_overlay::controller_overlay_state,
            controller_overlay::controller_overlay_displays,
            controller_overlay::controller_overlay_ready,
            obs_overlay::obs_source_info,
            workspace,
            snapshot,
            save_profile,
            create_profile,
            import_profile,
            profile_share::copy_profile_code,
            profile_share::copy_community_code,
            profile_share::read_profile_code,
            profile_share::preview_shared_profile,
            profile_share::import_shared_profile,
            game_share::copy_game_code,
            game_share::preview_shared_game,
            game_share::import_shared_game,
            profile_share::preview_profile_import,
            game_library::edit_game_library,
            game_library::duplicate_profile,
            preview_jsm,
            import_jsm,
            set_ui_navigation,
            import_files::read_import_file,
            export_profile,
            save_action_map_png,
            delete_profile,
            save_settings,
            hide_target_ready,
            hide_controller_groups,
            start_mapping,
            activate_profile,
            haptic_probe,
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
        .build(tauri::generate_context!())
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
