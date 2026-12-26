//! Opt-in topmost Studio panels. No game hooks, input sink or focus changes.
use crate::{background, text, AppState};
use motion_core::storage::ProfileEntry;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const MAP: &str = "studio-action-map";
pub const TUNE: &str = "studio-quick-tune";
#[derive(Default)]
pub struct Editing(AtomicBool);

impl Editing {
    pub fn blocked(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

#[tauri::command]
pub fn editing_draft(window: WebviewWindow, editing: State<'_, Editing>, blocked: bool) {
    if window.label() == "main" {
        editing.0.store(blocked, Ordering::Release);
    }
}

fn close(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.destroy();
    }
}
pub fn close_all(app: &AppHandle) {
    close(app, MAP);
    close(app, TUNE);
}
fn panels_enabled(state: &AppState) -> Result<bool, String> {
    let settings = state.settings.lock().map_err(text)?;
    Ok(settings.shortcuts_enabled && settings.quick_panels)
}

fn toggle(app: &AppHandle, label: &str) -> Result<(), String> {
    // A key edge sampled just before disable must not reopen a window after it.
    let state = app.state::<AppState>();
    let _operation = state.operations.lock().map_err(text)?;
    if !state.overlay_plugin.active() || !panels_enabled(&state)? {
        return Ok(());
    }
    let visible = app.get_webview_window(label).is_some();
    close_all(app);
    if visible || app.get_webview_window("main").is_none() {
        return Ok(());
    }
    let map = label == MAP;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Motion Studio")
        .initialization_script(format!(
            "window.__MS_QUICK__ = '{}';",
            if map { "map" } else { "tune" }
        ))
        .inner_size(if map { 940. } else { 390. }, if map { 576. } else { 460. })
        .always_on_top(true)
        .skip_taskbar(true)
        .decorations(false)
        .center()
        .resizable(false)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
        .map_err(text)?;
    if map {
        window.set_ignore_cursor_events(true).map_err(text)?
    }
    window.show().map_err(text)
}

#[derive(Default)]
pub struct Hotkeys {
    keys: [bool; 2],
    open: bool,
}
impl Hotkeys {
    pub fn poll(
        &mut self,
        app: &AppHandle,
        enabled: bool,
        down: impl Fn(i32) -> bool,
    ) -> Result<(), String> {
        if !enabled {
            if self.open {
                close_all(app);
                self.open = false
            }
            self.keys = [false; 2];
            return Ok(());
        }
        let modifiers =
            down(0x11) && down(0x12) && !down(0x10) && !down(0x5b) && !down(0x5c);
        for (index, (key, label)) in [(0x4d, MAP), (0x50, TUNE)].into_iter().enumerate() {
            let pressed = down(key);
            if !std::mem::replace(&mut self.keys[index], pressed) && pressed && modifiers {
                self.open = true;
                toggle(app, label)?;
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn quick_view(
    window: WebviewWindow,
    state: State<'_, AppState>,
    known: Option<String>,
) -> Result<Value, String> {
    let map = window.label() == MAP;
    if !map && window.label() != TUNE {
        return Err("Unknown panel".into());
    }
    let state = state.inner().clone();
    background(move||{
        if !state.overlay_plugin.active() { return Ok(Value::Null); }
        let (id,layers,revision,sony,steam)={
            let snapshot=state.client.snapshot.lock().map_err(text)?;
            let status=&snapshot.status;
            if !status.emitting||status.state!="running"||!snapshot.engine_ready{return Ok(Value::Null)}
            (status.profile_id.clone().ok_or("Missing profile")?,status.active_layers.clone(),status.revision,
                status.device.as_ref().is_some_and(|d|d.vendor==0x54c),
                status.device.as_ref().is_some_and(motion_core::sdl::steam::supported))
        };
        let key=json!([id,revision,if map{layers.clone()}else{vec![]},sony,steam]).to_string();
        if known.as_deref()==Some(&key){return Ok(json!({"key":key}))}
        let mut entry=state.store.load(&id).map_err(text)?;
        if map{
            let active=layers.iter().filter_map(|name|entry.profile.layers.iter().position(|l|&l.name==name)).collect::<Vec<_>>();
            entry.profile=motion_core::layers::resolve(&entry.profile,&active).map_err(text)?;
        }
        let language=state.settings.lock().map_err(text)?.language;
        Ok(json!({"key":key,"entry":entry,"revision":revision,"layers":layers,"sony":sony,"steam":steam,"language":language}))
    }).await
}

#[tauri::command]
pub async fn quick_save(
    window: WebviewWindow,
    state: State<'_, AppState>,
    expected: ProfileEntry,
    entry: ProfileEntry,
    revision: u64,
) -> Result<(), String> {
    if window.label() != TUNE {
        return Err("Unknown panel".into());
    }
    let app = window.app_handle().clone();
    let state = state.inner().clone();
    background(move || {
        use tauri::Emitter;
        let _guard = state.operations.lock().map_err(text)?;
        if !state.overlay_plugin.active() || !panels_enabled(&state)? {
            return Err("Overlay plugin unavailable".into());
        }
        if app.state::<Editing>().blocked() {
            return Err("请先保存或撤销当前配置的修改。".into());
        }
        {
            let snapshot = state.client.snapshot.lock().map_err(text)?;
            let s = &snapshot.status;
            if !s.emitting
                || s.state != "running"
                || s.revision != revision
                || s.profile_id.as_ref() != Some(&entry.id)
            {
                return Err("Active profile changed".into());
            }
        }
        let current = state.store.load(&entry.id).map_err(text)?;
        if serde_json::to_value(current).map_err(text)?
            != serde_json::to_value(expected).map_err(text)?
        {
            return Err("Profile changed. Reopen the panel.".into());
        }
        let result = crate::save_profile_locked(&state, entry)?;
        app.emit_to("main", "studio-quick-saved", &result.entry.id)
            .map_err(text)?;
        if let Some(e) = result.warning {
            return Err(e);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn close_quick(window: WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), MAP | TUNE) {
        window.destroy().map_err(text)?
    }
    Ok(())
}
