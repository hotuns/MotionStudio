//! User extensions are data packages. Only the main Studio window manages them.
//! None of their source files are served by the trusted ms-plugin protocol.
use crate::{background, client::Snapshot, text, AppState};
use anyhow::{bail, ensure, Context, Result};
use motion_core::storage::atomic_write;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const CAPABILITIES: &[&str] = &["device.read", "input.read", "motion.read", "storage.local"];
const LIMIT: usize = 512 * 1024;
const STORE: usize = 64 * 1024;
const FORMAT: &str = "ms-user-v1";

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    id: String,
    name: String,
    version: semver::Version,
    sdk_version: u32,
    #[serde(default)]
    author: String,
    #[serde(default)]
    description: String,
    entry: String,
    permissions: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Package {
    format: String,
    manifest: Manifest,
    html: String,
    css: String,
    js: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Installed {
    package: Package,
    enabled: bool,
    pinned: bool,
    directory: Option<PathBuf>,
    data: Value,
}
struct Session {
    items: BTreeMap<String, Installed>,
    pending: Option<Installed>,
    developer: bool,
    loaded: bool,
}
#[derive(Clone, Default)]
pub struct UserPlugins(Arc<Mutex<Session>>);
impl Default for Session {
    fn default() -> Self {
        Self {
            items: BTreeMap::new(),
            pending: None,
            developer: false,
            loaded: false,
        }
    }
}

fn valid_id(id: &str) -> bool {
    (3..=72).contains(&id.len())
        && id.contains('.')
        && id.split('.').all(|part| {
            part.starts_with(|c: char| c.is_ascii_lowercase())
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}
impl Package {
    fn check(&self) -> Result<()> {
        let m = &self.manifest;
        ensure!(
            self.format == FORMAT && m.sdk_version == 1 && m.entry == "index.html",
            "Expected ms-user-v1, SDK 1, entry index.html"
        );
        ensure!(
            valid_id(&m.id),
            "Use a lower-case dotted plugin id such as local.my-plugin"
        );
        ensure!(
            !m.name.trim().is_empty()
                && m.name.chars().count() <= 54
                && m.author.len() <= 180
                && m.description.len() <= 800
                && m.version.to_string().len() <= 40,
            "Invalid plugin metadata"
        );
        ensure!(
            m.permissions.len() <= CAPABILITIES.len()
                && m.permissions
                    .iter()
                    .enumerate()
                    .all(|(i, p)| CAPABILITIES.contains(&p.as_str())
                        && !m.permissions[..i].contains(p)),
            "Unsupported or duplicate permission"
        );
        ensure!(
            self.html.len() <= 65536
                && self.css.len() <= 32768
                && !self.js.trim().is_empty()
                && serde_json::to_vec(self)?.len() <= LIMIT,
            "Invalid or oversized user plugin"
        );
        Ok(())
    }
    fn digest(&self) -> String {
        format!("{:x}", Sha256::digest(serde_json::to_vec(self).unwrap()))
    }
    fn allows(&self, p: &str) -> bool {
        self.manifest.permissions.iter().any(|v| v == p)
    }
}
fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    ensure!(
        meta.is_file() && !meta.is_symlink() && meta.len() <= limit as u64,
        "Invalid plugin file"
    );
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            meta.file_attributes() & 0x400 == 0,
            "Linked plugin files are not supported"
        );
    }
    let mut buf = Vec::new();
    fs::File::open(path)?
        .take((limit + 1) as u64)
        .read_to_end(&mut buf)?;
    ensure!(buf.len() <= limit, "Plugin file too large");
    Ok(buf)
}
fn project(dir: &Path) -> Result<Package> {
    ensure!(dir.canonicalize()? == dir, "Project path changed");
    let source = |name: &str, max| -> Result<String> {
        let path = dir.join(name);
        ensure!(
            path.canonicalize()?.parent() == Some(dir),
            "Project file outside directory"
        );
        Ok(String::from_utf8(read(&path, max)?)?)
    };
    let pkg = Package {
        format: FORMAT.into(),
        manifest: serde_json::from_str(&source("manifest.json", 8192)?)?,
        html: source("index.html", 65536)?,
        css: source("style.css", 32768)?,
        js: source("main.js", LIMIT)?,
    };
    pkg.check()?;
    Ok(pkg)
}
fn record(root: &Path, id: &str) -> PathBuf {
    root.join(format!("pkg-{id}.json"))
}
fn save(root: &Path, item: &Installed) -> Result<()> {
    atomic_write(
        &record(root, &item.package.manifest.id),
        &serde_json::to_vec(item)?,
    )
}
fn load(root: &Path) -> Result<Session> {
    fs::create_dir_all(root)?;
    let mut session = Session {
        loaded: true,
        developer: root.join("developer.flag").is_file(),
        ..Default::default()
    };
    for entry in fs::read_dir(root)?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        let Ok(bytes) = read(&path, LIMIT + STORE + 8192) else {
            continue;
        };
        let Ok(item) = serde_json::from_slice::<Installed>(&bytes) else {
            continue;
        };
        let id = &item.package.manifest.id;
        if item.package.check().is_ok()
            && record(root, id) == path
            && item.data.is_object()
            && serde_json::to_vec(&item.data)?.len() <= STORE
        {
            session.items.insert(id.clone(), item);
        }
    }
    Ok(session)
}
fn info(item: &Installed) -> Value {
    json!({"manifest":item.package.manifest,"enabled":item.enabled,"pinned":item.pinned,
        "directory":item.directory,"digest":item.package.digest()})
}
fn sample(p: &Package, s: &Snapshot) -> Value {
    let mut out = json!({});
    let status = &s.status;
    let live = matches!(status.state.as_str(), "running" | "observing")
        && crate::controller_overlay::live(
            status,
            s.engine_ready,
            s.status_seen
                .is_some_and(|at| at.elapsed().as_millis() < 600),
        );
    if p.allows("device.read") {
        out["device"]=json!(status.device.as_ref().filter(|_|live).map(|d|
            json!({"name":d.name,"gyro":d.gyro,"accelerometer":d.accelerometer,"touchpads":d.touchpads,"buttons":d.buttons})));
    }
    if p.allows("input.read") {
        out["input"] = if live {
            json!({"buttons":status.buttons,"axes":status.axes,"touches":status.touches})
        } else {
            Value::Null
        };
    }
    if p.allows("motion.read") {
        let m = &status.motion;
        out["motion"] = if live && status.device.as_ref().is_some_and(|d| d.gyro) {
            json!({"gyro":status.gyro,"accel":m.accel_fresh.then_some(m.accel_g),"orientation":m.orientation_quat})
        } else {
            Value::Null
        };
    }
    out
}

const DOCS: &[(&str, &str)] = &[
    ("API.md", include_str!("../../plugin-sdk/API.md")),
    (
        "ms-plugin.d.ts",
        include_str!("../../plugin-sdk/ms-plugin.d.ts"),
    ),
    ("AGENTS.md", include_str!("../../plugin-sdk/AGENTS.md")),
];
fn scaffold(dir: &Path, example: &str) -> Result<()> {
    let (name, permissions, code) = match example {
        "counter" => (
            "Button counter",
            vec!["input.read", "storage.local"],
            include_str!("../../plugin-sdk/counter.js"),
        ),
        "attitude" => (
            "Motion scope",
            vec!["motion.read"],
            include_str!("../../plugin-sdk/attitude.js"),
        ),
        "sticks" => (
            "Stick trails",
            vec!["input.read", "device.read"],
            include_str!("../../plugin-sdk/sticks.js"),
        ),
        _ => bail!("Unknown example"),
    };
    let id = Uuid::new_v4().simple().to_string();
    let manifest = json!({"id":format!("local.p{}",&id[..12]),"name":name,"version":"1.0.0","author":"Local",
        "description":"Motion Studio SDK 1","entry":"index.html","sdkVersion":1,"permissions":permissions});
    fs::create_dir(dir)?;
    fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec_pretty(&manifest)?,
    )?;
    fs::write(
        dir.join("index.html"),
        include_str!("../../plugin-sdk/index.html"),
    )?;
    fs::write(
        dir.join("style.css"),
        include_str!("../../plugin-sdk/style.css"),
    )?;
    fs::write(dir.join("main.js"), code)?;
    for (path, text) in DOCS {
        fs::write(dir.join(path), text)?;
    }
    Ok(())
}
fn pick_folder(app: &AppHandle) -> Result<Option<PathBuf>> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .map(|p| Ok(p.into_path()?.canonicalize()?))
        .transpose()
}
fn pick_package(app: &AppHandle) -> Result<Option<Package>> {
    let Some(path) = app
        .dialog()
        .file()
        .add_filter("User plugin", &["msplugin"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let bytes = read(&path.into_path()?, LIMIT)?;
    let pkg: Package =
        serde_json::from_slice(&bytes).context("Expected a user plugin package (ms-user-v1)")?;
    pkg.check()?;
    Ok(Some(pkg))
}
impl Session {
    fn commit(&mut self, root: &Path, item: Installed) -> Result<()> {
        save(root, &item)?;
        self.items.insert(item.package.manifest.id.clone(), item);
        Ok(())
    }
    fn approve(&mut self, root: &Path, hash: &str) -> Result<()> {
        let mut next = self.pending.take().context("No pending plugin")?;
        ensure!(next.package.digest() == hash, "Package changed");
        ensure!(
            next.directory.is_none() || self.developer,
            "Developer mode disabled"
        );
        if let Some(old) = self.items.get(&next.package.manifest.id) {
            next.enabled = old.enabled;
            next.pinned = old.pinned;
            next.data = old.data.clone();
        }
        self.commit(root, next)
    }
    fn manage(
        &mut self,
        root: &Path,
        app: &AppHandle,
        action: &str,
        id: &str,
        arg: &Value,
    ) -> Result<Value> {
        match action {
            "list" => {
                return Ok(
                    json!({"developer":self.developer,"items":self.items.values().map(info).collect::<Vec<_>>()}),
                )
            }
            "developer" => {
                let on = arg.as_bool().context("Expected toggle")?;
                let flag = root.join("developer.flag");
                if on {
                    atomic_write(&flag, b"1")?
                } else if flag.exists() {
                    fs::remove_file(flag)?
                }
                self.developer = on;
                self.pending = None;
            }
            "create" | "directory" | "inspect" => {
                self.pending = None;
                let (package, directory) = if action == "inspect" {
                    let Some(pkg) = pick_package(app)? else {
                        return Ok(Value::Null);
                    };
                    (pkg, None)
                } else {
                    ensure!(self.developer, "Developer mode disabled");
                    let Some(mut path) = pick_folder(app)? else {
                        return Ok(Value::Null);
                    };
                    if action == "create" {
                        let template = arg.as_str().context("Expected example")?;
                        path = path.join(format!("ms-plugin-{}", Uuid::new_v4().simple()));
                        scaffold(&path, template)?;
                    }
                    (project(&path)?, Some(path))
                };
                let next = Installed {
                    package,
                    directory,
                    enabled: true,
                    pinned: false,
                    data: json!({}),
                };
                let view = info(&next);
                self.pending = Some(next);
                return Ok(view);
            }
            "approve" => self.approve(root, arg.as_str().context("Missing package digest")?)?,
            "cancel" => self.pending = None,
            _ => {
                ensure!(valid_id(id), "Invalid plugin id");
                let current = self.items.get(id).context("Plugin not installed")?;
                if action == "open" {
                    ensure!(current.enabled, "Disabled plugin");
                    return Ok(
                        json!({"package":current.package,"digest":current.package.digest(),
                        "storage":if current.package.allows("storage.local"){current.data.clone()}else{json!({})}}),
                    );
                }
                if action == "reload" || action == "folder" {
                    ensure!(self.developer, "Developer mode disabled");
                    let dir = current
                        .directory
                        .as_deref()
                        .context("No development directory")?;
                    if action == "folder" {
                        ensure!(
                            dir.is_dir() && dir.canonicalize()? == dir,
                            "Project directory unavailable"
                        );
                        open::that(dir)?;
                        return Ok(Value::Null);
                    }
                    ensure!(current.enabled, "Disabled plugin");
                    let pkg = project(dir)?;
                    ensure!(
                        current.package.manifest == pkg.manifest,
                        "Manifest changed. Reload the folder and review permissions."
                    );
                    if pkg.digest() == current.package.digest() {
                        return Ok(Value::Null);
                    }
                    let mut next = current.clone();
                    next.package = pkg;
                    self.commit(root, next)?;
                    return Ok(json!(true));
                }
                if action == "pack" {
                    let pkg = if let Some(path) = &current.directory {
                        ensure!(self.developer, "Developer mode disabled");
                        let p = project(path)?;
                        ensure!(
                            p.manifest == current.package.manifest,
                            "Reload folder to review the manifest"
                        );
                        p
                    } else {
                        current.package.clone()
                    };
                    let file = app
                        .dialog()
                        .file()
                        .set_file_name(format!("{id}.msplugin"))
                        .add_filter("User plugin", &["msplugin"])
                        .blocking_save_file();
                    if let Some(file) = file {
                        let path = file.into_path()?;
                        ensure!(
                            path.extension().and_then(|v| v.to_str()) == Some("msplugin"),
                            "Expected .msplugin"
                        );
                        atomic_write(&path, &serde_json::to_vec(&pkg)?)?;
                        return Ok(json!(true));
                    }
                    return Ok(Value::Null);
                }
                if action == "remove" {
                    fs::remove_file(record(root, id))?;
                    self.items.remove(id);
                    return Ok(Value::Null);
                }
                let mut next = current.clone();
                match action {
                    "enable" => next.enabled = true,
                    "pin" => {
                        ensure!(next.enabled, "Disabled plugin");
                        next.pinned = true
                    }
                    "unpin" => next.pinned = false,
                    "storage" => {
                        ensure!(
                            next.enabled
                                && next.package.allows("storage.local")
                                && arg["digest"] == next.package.digest(),
                            "Storage permission denied"
                        );
                        let data = &arg["data"];
                        ensure!(
                            data.is_object() && serde_json::to_vec(data)?.len() <= STORE,
                            "64 KiB storage limit"
                        );
                        next.data = data.clone()
                    }
                    _ => bail!("Unknown user plugin operation"),
                }
                self.commit(root, next)?;
            }
        };
        Ok(Value::Null)
    }
}

#[tauri::command]
pub async fn user_plugin(
    window: WebviewWindow,
    state: State<'_, AppState>,
    service: State<'_, UserPlugins>,
    action: String,
    id: String,
    arg: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let app = window.app_handle().clone();
    let root = state.store.root.join("user-plugins");
    let service = service.inner().clone();
    background(move || {
        let mut db = service.0.lock().map_err(text)?;
        if !db.loaded {
            *db = load(&root).map_err(text)?;
        }
        db.manage(&root, &app, &action, &id, &arg.unwrap_or_default())
            .map_err(|e| format!("{e:#}"))
    })
    .await
}
#[tauri::command]
pub fn user_plugin_sample(
    window: WebviewWindow,
    state: State<'_, AppState>,
    service: State<'_, UserPlugins>,
    id: String,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let Ok(db) = service.0.try_lock() else {
        return Ok(Value::Null);
    };
    let plugin = db
        .items
        .get(&id)
        .filter(|item| item.enabled)
        .ok_or("Plugin unavailable")?;
    let snapshot = state.client.snapshot.lock().map_err(text)?;
    Ok(sample(&plugin.package, &snapshot))
}

#[tauri::command]
pub async fn filter_library(
    window: WebviewWindow,
    state: State<'_, AppState>,
    action: String,
    content: Option<String>,
) -> Result<Option<String>, String> {
    let root = state.store.root.clone();
    if window.label() != "main" || !crate::plugins::enabled(&root, "filters") {
        return Err("Filter Lab plugin unavailable".into());
    }
    let app = window.app_handle().clone();
    background(move || {
        let path = root.join("filter-library.json");
        if action == "list" {
            return match fs::read_to_string(path) {
                Ok(data) => Ok(Some(data)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(text(e)),
            };
        }
        let data = content.ok_or("Missing filter data")?;
        if data.len() > 8 * 1024 * 1024 {
            return Err("Filter library exceeds 8 MiB".into());
        }
        let parsed: Value = serde_json::from_str(&data).map_err(text)?;
        let target = match action.as_str() {
            "save" if parsed.is_array() => path,
            "export" if parsed["format"] == "msfilter-v1" => {
                let Some(file) = app
                    .dialog()
                    .file()
                    .set_file_name("filter.msfilter")
                    .add_filter("Motion Studio filter", &["msfilter"])
                    .blocking_save_file()
                else {
                    return Ok(None);
                };
                let file = file.into_path().map_err(text)?;
                if file.extension().and_then(|v| v.to_str()) != Some("msfilter") {
                    return Err("Expected .msfilter".into());
                }
                file
            }
            _ => return Err("Invalid filter data".into()),
        };
        atomic_write(&target, data.as_bytes()).map_err(text)?;
        Ok(Some("ok".into()))
    })
    .await
}

#[tauri::command]
pub async fn ai_text(window: WebviewWindow, content: String, file: bool) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let app = window.app_handle().clone();
    background(move || {
        if !file {
            clipboard_win::set_clipboard_string(&content).map_err(text)?;
            return Ok(true);
        }
        let Some(path) = app
            .dialog()
            .file()
            .set_file_name("MotionStudio.log")
            .add_filter("Log", &["log", "txt"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = path.into_path().map_err(text)?;
        if !matches!(
            path.extension().and_then(|v| v.to_str()),
            Some("log" | "txt")
        ) {
            return Err("Expected .log or .txt".into());
        }
        atomic_write(&path, content.as_bytes()).map_err(text)?;
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn projects_are_portable_and_permissions_are_explicit() {
        let temp = tempfile::tempdir().unwrap();
        for name in ["sticks", "counter", "attitude"] {
            let dir = temp.path().join(name);
            scaffold(&dir, name).unwrap();
            let mut p = project(&dir.canonicalize().unwrap()).unwrap();
            let copy: Package = serde_json::from_slice(&serde_json::to_vec(&p).unwrap()).unwrap();
            assert_eq!(copy.digest(), p.digest());
            p.manifest.permissions.push("system.exec".into());
            assert!(p.check().is_err());
        }
        for id in ["training", "../x", "a.b/c", "a..b", "A.b", "x.y:ads"] {
            assert!(!valid_id(id));
        }
    }
    #[test]
    fn approved_snapshot_is_immutable_and_storage_is_scoped() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("source");
        scaffold(&dir, "sticks").unwrap();
        let p = project(&dir.canonicalize().unwrap()).unwrap();
        let id = p.manifest.id.clone();
        let root = temp.path().join("installed");
        let mut db = load(&root).unwrap();
        let mut next = Installed {
            package: p.clone(),
            directory: None,
            enabled: true,
            pinned: false,
            data: json!({}),
        };
        db.pending = Some(next.clone());
        assert!(db.approve(&root, "wrong").is_err());
        next.data = json!({"mine":1});
        db.pending = Some(next);
        db.approve(&root, &p.digest()).unwrap();
        fs::write(dir.join("main.js"), "throw new Error()").unwrap();
        let loaded = load(&root).unwrap();
        assert_eq!(loaded.items[&id].package.digest(), p.digest());
        assert_eq!(loaded.items[&id].data["mine"], 1);
        let mut s = Snapshot::default();
        s.engine_ready = true;
        s.status_seen = Some(std::time::Instant::now());
        s.status.state = "observing".into();
        s.status.device=Some(serde_json::from_value(json!({"id":1,"name":"Mock","path":"private","vendor":0,"product":0,"gyro":true,"gamepad":true,"accelerometer":true,"buttons":[]})).unwrap());
        let frame = sample(&p, &s);
        assert!(frame.get("motion").is_none());
        assert!(!frame.to_string().contains("private"));
        assert!(frame["input"].is_object());
        s.status_seen = None;
        assert!(sample(&p, &s)["input"].is_null());
    }
}
