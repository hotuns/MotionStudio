//! First-party plugins share a catalog, lifecycle and code verification path.
//! The registry is built into Studio. Neither the webview nor a network feed
//! may supply a filesystem path, executable name or download URL.
mod catalog;
mod package;
use crate::{text, AppState};
use anyhow::{ensure, Context, Result};
use motion_core::storage::{atomic_write, UpdateSource};
use package::{registered, Manifest, Package, BUNDLED, INCOMPATIBLE, INVALID, LIMIT, REGISTRY};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::{
    http::{Request, Response},
    Manager, State, UriSchemeContext, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct PluginManager(tokio::sync::Mutex<Option<(UpdateSource, catalog::Offers)>>);
#[derive(Default, Serialize, Deserialize)]
struct Preferences {
    disabled: bool,
    pinned: bool,
}
#[derive(Deserialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Status,
    Check,
    Local,
    Online,
    Restore,
    Enable,
    Pin,
    Unpin,
    Remove,
    RemoveData,
}
const BUILT_INS: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/bundled-plugins.rs"));

fn bundle(id: &str) -> Option<&'static [u8]> {
    BUILT_INS.iter().find(|(name, _)| *name == id)
        .map(|(_, bytes)| *bytes).filter(|bytes| !bytes.is_empty())
}

pub fn provision_bundled(root: &Path) -> Result<()> {
    let mut failures = Vec::new();
    for &(id, bytes) in BUILT_INS {
        if bytes.is_empty() { continue; }
        let result = Plugin::new(root, id).and_then(|plugin| plugin.provision(bytes));
        if let Err(error) = result {
            failures.push(format!("{id}: {error:#}"));
        }
    }
    ensure!(failures.is_empty(), "{}", failures.join(", "));
    Ok(())
}

struct Plugin<'a> {
    root: &'a Path,
    id: &'a str,
}
impl<'a> Plugin<'a> {
    fn new(root: &'a Path, id: &'a str) -> Result<Self> {
        registered(id)?;
        Ok(Self { root, id })
    }
    fn file(&self) -> PathBuf {
        self.root
            .join("plugins")
            .join(format!("{}.msplugin", self.id))
    }
    fn prefs(&self) -> Result<Preferences> {
        let path = self.file().with_extension("state.json");
        if !path.try_exists()? {
            return Ok(Preferences::default());
        }
        Ok(serde_json::from_slice(&read(&path, 4096)?)?)
    }
    fn installed(&self) -> Result<Package> {
        package::parse(self.id, &read(&self.file(), LIMIT)?, false)
    }
    fn active(&self) -> Result<Package> {
        ensure!(!self.prefs()?.disabled, "Plugin disabled");
        let plugin = self.installed()?;
        ensure!(plugin.meta.compatible(), INCOMPATIBLE);
        Ok(plugin)
    }
    fn provision(&self, bytes: &[u8]) -> Result<()> {
        let file = self.file();
        if file.with_extension("removed").try_exists()? { return Ok(()); }
        if file.try_exists()? {
            let current = read(&file, LIMIT)?;
            if current == bytes { return Ok(()); }
            if let Ok(existing) = package::parse(self.id, &current, false) {
                let next = BUNDLED.get(self.id).context(INVALID)?;
                if existing.signed && existing.meta.compatible() && existing.meta.version >= next.version {
                    return Ok(());
                }
            }
        }
        self.install(bytes, None)
    }
    fn install(&self, bytes: &[u8], offer: Option<&Manifest>) -> Result<()> {
        let next = package::parse(self.id, bytes, offer.is_some())
            .map_err(|_| anyhow::anyhow!(INVALID))?;
        ensure!(next.meta.compatible(), INCOMPATIBLE);
        if let Some(expected) = offer {
            ensure!(expected == &next.meta, INVALID);
        }
        if let Ok(old) = self.installed() {
            ensure!(
                !old.meta.compatible() || next.meta.version >= old.meta.version,
                "已安装更新的插件版本。"
            );
            ensure!(
                next.meta.version != old.meta.version || next.meta.sha256 == old.meta.sha256,
                INVALID
            );
        }
        atomic_write(&self.file(), bytes)?;
        remove(&self.file().with_extension("removed"))?;
        Ok(())
    }
    fn change(&self, action: Action) -> Result<()> {
        let file = self.file();
        let prefs = file.with_extension("state.json");
        if matches!(action, Action::Remove | Action::RemoveData) {
            if action == Action::RemoveData {
                // Shared presets, game cards and historical backups are never purged.
                if self.id == "training" {
                    for name in ["reports.json", "reports.json.bak"] {
                        remove(&self.root.join("personal").join(name))?;
                    }
                }
            }
            if bundle(self.id).is_some() {
                atomic_write(&file.with_extension("removed"), b"opt-out")?;
            }
            remove(&file)?;
            return remove(&prefs);
        }
        ensure!(file.is_file(), "Plugin missing");
        let mut settings = self.prefs()?;
        match action {
            Action::Enable => {
                ensure!(self.installed()?.meta.compatible(), INCOMPATIBLE);
                settings.disabled = false;
            }
            Action::Pin => {
                self.active()?;
                settings.pinned = true;
            }
            Action::Unpin => settings.pinned = false,
            _ => anyhow::bail!("Unknown plugin operation"),
        }
        atomic_write(&prefs, &serde_json::to_vec(&settings)?)
    }
    fn status(&self, offer: Option<&catalog::Offer>) -> Result<Value> {
        let exists = self.file().try_exists()?;
        let data = self.installed().ok();
        let current = data.as_ref().map(|p| &p.meta);
        let prefs = self.prefs()?;
        let bundled = bundle(self.id).and_then(|_| BUNDLED.get(self.id));
        let available = offer.filter(|_| bundled.is_none()).map(|o| &o.meta);
        let compatible = current.is_some_and(Manifest::compatible);
        let update = exists
            && available.is_some_and(|v| {
                v.compatible() && current.is_none_or(|old| !compatible || v.version > old.version)
            });
        Ok(
            json!({"id":self.id,"installed":exists,"current":current,"available":available,
            "bundled":bundled,"enabled":exists&&!prefs.disabled&&compatible,
            "pinned":exists&&prefs.pinned,"compatible":compatible,"update":update,
            "signed":data.is_some_and(|p|p.signed),"availableCompatible":available.is_none_or(Manifest::compatible)}),
        )
    }
}
fn remove(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}
fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= limit, INVALID);
    Ok(bytes)
}
pub fn enabled(root: &Path, id: &str) -> bool {
    Plugin::new(root, id).and_then(|p| p.active()).is_ok()
}
pub(crate) fn overlay_module(root: &Path) -> Option<(String, Vec<u8>)> {
    let package = Plugin::new(root, "overlay").and_then(|p| p.active()).ok()?;
    Some((package.meta.sha256, package.code))
}

fn permitted_window(label: &str, id: &str, query: Option<&str>) -> bool {
    match label {
        "main" => query.is_some_and(|s| s.len() == 64),
        crate::controller_overlay::LABEL | crate::quick::MAP | crate::quick::TUNE => {
            id == "overlay" && query == Some("window")
        }
        _ => false,
    }
}

fn module_for(state: &AppState, label: &str, req: &Request<Vec<u8>>) -> Option<Vec<u8>> {
    let id = req.uri().path().strip_prefix('/')?.strip_suffix(".js")?;
    let query = req.uri().query();
    if !permitted_window(label, id, query) {
        return None;
    }
    if label != "main" {
        return state.overlay_plugin.script();
    }
    let module = Plugin::new(&state.store.root, id)
        .and_then(|p| p.active())
        .ok()?;
    (query == Some(module.meta.sha256.as_str())).then_some(module.code)
}

pub fn serve(ctx: UriSchemeContext<'_, tauri::Wry>, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let code = ctx
        .app_handle()
        .try_state::<AppState>()
        .and_then(|state| module_for(&state, ctx.webview_label(), &req));
    if let Some(code) = code {
        return Response::builder()
            .header("Content-Type", "application/javascript; charset=utf-8")
            .header("Cache-Control", "no-store")
            .body(code)
            .unwrap();
    }
    Response::builder().status(404).body(Vec::new()).unwrap()
}

fn apply(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
    action: Action,
    bytes: Option<Vec<u8>>,
    offers: &catalog::Offers,
    source: UpdateSource,
) -> Result<Vec<Value>> {
    let root = &state.store.root;
    {
        let _guard = state
            .operations
            .lock()
            .map_err(|_| anyhow::anyhow!("Studio busy"))?;
        if matches!(action, Action::Status | Action::Check) {
            // Reconcile a removed or damaged package with already running surfaces.
            crate::controller_overlay::refresh_plugin(app, state);
        } else {
            if id == "steamcontroller" && matches!(action, Action::Remove | Action::RemoveData) {
                let snapshot = state.client.snapshot.lock().map_err(|_| anyhow::anyhow!("Studio busy"))?;
                ensure!(!snapshot.status.steam_controller,
                    "请先停止 Steam Controller 2 映射或观察，再卸载插件。");
            }
            let plugin = Plugin::new(root, id)?;
            let refresh = id == "overlay"
                && !matches!(action, Action::Pin | Action::Unpin)
                && (action != Action::Local || bytes.is_some());
            match action {
                Action::Restore => {
                    plugin.install(bundle(id).context(INVALID)?, None)?;
                }
                Action::Local => {
                    if let Some(data) = bytes {
                        plugin.install(&data, None)?;
                    }
                }
                Action::Online => {
                    ensure!(
                        state.settings.lock().unwrap().effective_update_source() == source,
                        "更新源已更改，请重新检查插件更新。"
                    );
                    plugin.install(
                        &bytes.context(INVALID)?,
                        Some(&offers.get(id).context(INVALID)?.meta),
                    )?;
                }
                _ => plugin.change(action)?,
            }
            if refresh {
                crate::controller_overlay::refresh_plugin(app, state);
            }
        }
        if state.curve_scan.active() && !enabled(root, "curvescan") {
            state.curve_scan.cancel();
        }
    }
    if id == "dualsense" || matches!(action, Action::Status | Action::Check) {
        state.dualsense_plugin.store(enabled(root, "dualsense"), std::sync::atomic::Ordering::Release);
    }
    REGISTRY
        .keys()
        .map(|name| {
            Plugin::new(root, name)?
                .status(offers.get(name))
                .or_else(|_| Ok(json!({"id":name,"installed":true,"broken":true})))
        })
        .collect()
}
#[tauri::command]
pub async fn dualsense_bt_audio(
    state: State<'_, AppState>, window: tauri::WebviewWindow, device_id: u32,
    session: u64, action: motion_core::haptics::bt_audio::Action,
) -> std::result::Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let state = state.inner().clone();
    crate::background(move || {
        if !matches!(action, motion_core::haptics::bt_audio::Action::End)
            && !state.dualsense_plugin.load(std::sync::atomic::Ordering::Acquire) {
            return Err("Plugin disabled".into());
        }
        state.client.request(motion_core::protocol::Command::BluetoothAudio { device_id, session, action })
    }).await
}

#[tauri::command]
pub async fn dualsense_output(
    state: State<'_, AppState>, window: tauri::WebviewWindow, device_id: u32,
    output: motion_core::dualsense_relay::AudioOutput, volume: u8,
) -> std::result::Result<(), String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let state = state.inner().clone();
    crate::background(move || {
        let _lock = state.operations.lock().map_err(crate::text)?;
        if !enabled(&state.store.root, "dualsense") { return Err("Plugin disabled".into()); }
        state.client.request(motion_core::protocol::Command::SetControllerAudio { device_id, output, volume })?;
        if matches!(output, motion_core::dualsense_relay::AudioOutput::Speaker) {
            let mut current = state.settings.lock().map_err(crate::text)?;
            if current.dualsense_speaker_volume != volume {
                let mut next = current.clone();
                next.dualsense_speaker_volume = volume;
                state.store.save_settings(&next).map_err(|_| "Speaker volume not saved".to_string())?;
                *current = next;
            }
        }
        Ok(())
    }).await
}

#[tauri::command]
pub async fn dualsense_audio(
    state: State<'_, AppState>, window: tauri::WebviewWindow, device_id: u32,
    mic: bool, mute: Option<bool>, volume: Option<u8>,
) -> std::result::Result<Option<(bool, i32)>, String> {
    if window.label() != "main" { return Err("Main window required".into()); }
    let state = state.inner().clone();
    crate::background(move || {
        let _lock = state.operations.lock().map_err(crate::text)?;
        if !enabled(&state.store.root, "dualsense") { return Err("Plugin disabled".into()); }
        let device = {
            let snapshot = state.client.snapshot.lock().map_err(crate::text)?;
            snapshot.status.device.clone().filter(|d| d.id == device_id && snapshot.engine_ready
                && !matches!(snapshot.status.state.as_str(), "waiting" | "faulted"))
        }.ok_or("Controller disconnected")?;
        motion_core::dualsense_relay::endpoint(&device, mic, mute, volume).map_err(crate::text)
    }).await
}

#[tauri::command]
pub async fn plugin_manager(
    window: WebviewWindow,
    state: State<'_, AppState>,
    manager: State<'_, PluginManager>,
    action: Action,
    id: String,
) -> Result<Vec<Value>, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    if !matches!(action, Action::Status | Action::Check) {
        registered(&id).map_err(text)?;
    }
    let mut session = manager.0.lock().await;
    let source = state
        .settings
        .lock()
        .map_err(text)?
        .effective_update_source();
    if session.as_ref().is_some_and(|(s, _)| *s != source) {
        *session = None;
    }
    let (_, offers) = session.get_or_insert_with(|| (source, catalog::Offers::new()));
    if action == Action::Check || (action == Action::Online && !offers.contains_key(&id)) {
        *offers = catalog::check(source).await.map_err(|err| {
            state.client.log(format!("Plugin catalog: {err}"));
            "未能获取已验证的插件列表，请检查更新源或从文件安装。".to_string()
        })?;
    }
    let bytes = match action {
        Action::Online => {
            let offer = offers.get(&id).ok_or("当前更新源未提供此插件。")?;
            if !offer.meta.compatible() {
                return Err(INCOMPATIBLE.into());
            }
            Some(catalog::download(offer).await.map_err(|err| {
                state.client.log(format!("Plugin download: {err}"));
                "在线安装失败，请检查更新源或选择本地插件包。".to_owned()
            })?)
        }
        Action::Local => {
            let app = window.app_handle().clone();
            crate::background(move || {
                let selected = app
                    .dialog()
                    .file()
                    .add_filter("Motion Studio", &["msplugin"])
                    .blocking_pick_file();
                selected
                    .map(|file| read(&file.into_path().map_err(text)?, LIMIT).map_err(text))
                    .transpose()
            })
            .await?
        }
        _ => None,
    };
    let state = state.inner().clone();
    let offers = offers.clone();
    let app = window.app_handle().clone();
    let result = crate::background(move || {
        apply(&app, &state, &id, action, bytes, &offers, source).map_err(text)
    })
    .await;
    drop(session);
    result
}
#[cfg(test)]
mod tests;
