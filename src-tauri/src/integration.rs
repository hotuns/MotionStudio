use crate::{backups, distribution::Layout, text, updates, AppState};
use anyhow::{ensure, Result};
use motion_core::storage::atomic_write;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use windows::{
    core::{Interface, HSTRING},
    Win32::{
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_Startup, IShellLinkW,
            SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT,
        },
    },
};

#[derive(Serialize, Deserialize)]
struct Link {
    hash: String,
    entry: PathBuf,
    tray: bool,
}
type Links = BTreeMap<String, Link>;
const KINDS: [&str; 3] = ["desktop", "menu", "startup"];
fn shortcut(layout: &Layout, kind: &str) -> Result<PathBuf> {
    let id = match kind {
        "desktop" => FOLDERID_Desktop,
        "menu" => FOLDERID_Programs,
        "startup" => FOLDERID_Startup,
        _ => anyhow::bail!("Unknown shortcut"),
    };
    let folder = unsafe {
        let p = SHGetKnownFolderPath(&id, KF_FLAG_DEFAULT, None)?;
        let path = p.to_string();
        CoTaskMemFree(Some(p.0.cast()));
        PathBuf::from(path?)
    };
    let name = if layout.development {
        "Dev"
    } else if layout.portable {
        "Portable"
    } else {
        "User"
    };
    Ok(folder.join(format!("Motion Studio {name}.lnk")))
}
fn create(entry: &Path, tray: bool) -> Result<Vec<u8>> {
    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("Motion Studio.lnk");
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        struct Com;
        impl Drop for Com {
            fn drop(&mut self) {
                unsafe { CoUninitialize() }
            }
        }
        let _com = Com;
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.SetPath(&HSTRING::from(entry.as_os_str()))?;
        link.SetWorkingDirectory(&HSTRING::from(entry.parent().unwrap().as_os_str()))?;
        if tray {
            link.SetArguments(&HSTRING::from("--tray"))?;
        }
        let file: IPersistFile = link.cast()?;
        file.Save(&HSTRING::from(path.as_os_str()), true)?;
    }
    Ok(fs::read(path)?)
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn status(file: &Path, link: Option<&Link>, entry: &Path) -> Result<&'static str> {
    if !file.try_exists()? {
        return Ok("off");
    }
    if let Some(record) = link {
        if fs::symlink_metadata(file)?.file_type().is_file()
            && record.hash == hash(&fs::read(file)?)
        {
            return Ok(if record.entry == entry { "on" } else { "moved" });
        }
    }
    Ok("conflict")
}
fn run(
    app: &tauri::AppHandle,
    state: &AppState,
    action: &str,
    kind: &str,
    restart: updates::PortableRestart,
) -> Result<Value> {
    let l = app.state::<Layout>();
    let root = &state.store.root;
    let source = app.path().app_data_dir()?;
    let installed = !l.portable && !l.development && l.data.is_none();
    let target = backups::Archive::installed(&source);
    let archive = if l.managed() {
        Some(backups::Archive::portable(&l)?)
    } else if installed {
        Some(backups::Archive::installed(root))
    } else {
        None
    };
    let selected = if action == "from_portable" {
        ensure!(installed, "Installed edition required");
        let Some(folder) = app.dialog().file().blocking_pick_folder() else {
            return Ok(Value::Null);
        };
        Some(backups::portable_source(&folder.into_path()?)?)
    } else {
        None
    };
    let file = root.join("integration.json");
    let mut links: Links = if file.try_exists()? {
        serde_json::from_slice(&fs::read(&file)?)?
    } else {
        Links::new()
    };
    let _guard = if action == "status" {
        None
    } else {
        Some(
            state
                .operations
                .try_lock()
                .map_err(|_| anyhow::anyhow!("Studio busy"))?,
        )
    };
    match action {
        "status" => {}
        "folder" => open::that(l.root())?,
        "data" => open::that(root)?,
        "installer" if l.managed() => open::that("https://ms.hotuns.me/download/")?,
        "migrate" if l.managed() => {
            ensure!(!state.curve_scan.active(), "Studio busy");
            target.migrate(root)?;
        }
        "backup" if archive.is_some() => {
            archive.as_ref().unwrap().save()?;
        }
        "restore" | "import" | "rollback" | "from_portable" => {
            let Some(archive) = archive else { anyhow::bail!("Default data path required") };
            ensure!(l.managed() || matches!(action, "restore" | "from_portable"), "Portable mode required");
            ensure!(!state.curve_scan.active(), "Studio busy");
            updates::stop_mapping_for_update(state).map_err(anyhow::Error::msg)?;
            match action {
                "restore" => archive.restore(kind)?,
                "from_portable" => archive.migrate(selected.as_deref().unwrap())?,
                "import" => archive.import(&source)?,
                _ => {
                    archive.save()?;
                    l.rollback()?;
                }
            }
            *restart.lock().unwrap() = Some(l.entry.clone());
            app.exit(0);
            return Ok(Value::Null);
        }
        "enable" | "tray" | "disable" => {
            ensure!(
                l.data.is_none() || l.managed(),
                "Shortcut requires the default data path"
            );
            let path = shortcut(&l, kind)?;
            let old = status(&path, links.get(kind), &l.entry)?;
            ensure!(
                old != "conflict",
                "This shortcut belongs to another application"
            );
            if action == "disable" {
                if old != "off" {
                    fs::remove_file(path)?;
                }
                links.remove(kind);
            } else {
                let tray = action == "tray" && kind == "startup";
                let bytes = std::thread::spawn({
                    let entry = l.entry.clone();
                    move || create(&entry, tray)
                })
                .join()
                .map_err(|_| anyhow::anyhow!("Shortcut creation failed"))??;
                ensure!(
                    old == status(&path, links.get(kind), &l.entry)?,
                    "Shortcut changed"
                );
                if old == "off" {
                    use std::io::Write;
                    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
                    tmp.write_all(&bytes)?;
                    tmp.persist_noclobber(path)?;
                } else {
                    atomic_write(&path, &bytes)?;
                }
                links.insert(
                    kind.into(),
                    Link {
                        hash: hash(&bytes),
                        entry: l.entry.clone(),
                        tray,
                    },
                );
            }
            atomic_write(&file, &serde_json::to_vec_pretty(&links)?)?;
        }
        _ => anyhow::bail!("Unknown integration action"),
    }
    let mut items = BTreeMap::new();
    for k in KINDS {
        let value = shortcut(&l, k)
            .and_then(|p| status(&p, links.get(k), &l.entry))
            .unwrap_or("unavailable");
        items.insert(k, value);
    }
    Ok(
        json!({"mode":if l.development{"development"}else if l.portable{"portable"}else{"installed"},
        "entry":l.entry,"data":root,"managed":l.managed(),"custom":l.data.is_some()&&!l.managed(),
        "links":items,"tray":links.get("startup").is_some_and(|v|v.tray),
        "previous":l.previous()?,"backups":archive.as_ref().map(backups::Archive::list).transpose()?.unwrap_or_default(),
        "canImport":l.managed()&&source.join("profiles").is_dir(),"installedData":source,
        "migrationPending":l.managed()&&target.has_pending().unwrap_or(false),
        "supportsMigration":archive.is_some(),
        "version":env!("CARGO_PKG_VERSION")}),
    )
}
#[tauri::command]
pub async fn system_integration(
    window: WebviewWindow,
    state: State<'_, AppState>,
    updates: State<'_, updates::Updates>,
    action: String,
    kind: String,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    let app = window.app_handle().clone();
    let state = state.inner().clone();
    let restart = updates.restart.clone();
    crate::background(move || run(&app, &state, &action, &kind, restart).map_err(text)).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn close_to_tray_defaults_on_and_preserves_opt_out() {
        use motion_core::storage::Settings;
        let mut settings: Settings = serde_json::from_str(r#"{"version":1}"#).unwrap();
        assert!(settings.close_to_tray);
        settings.close_to_tray = false;
        let saved = serde_json::to_vec(&settings).unwrap();
        assert!(!serde_json::from_slice::<Settings>(&saved).unwrap().close_to_tray);
    }

    #[test]
    fn unrelated_or_modified_shortcuts_are_never_owned() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("mock.lnk");
        let entry = tmp.path().join("mock.exe");
        let record = Link {
            entry: entry.clone(),
            hash: hash(b"ours"),
            tray: false,
        };
        assert_eq!(status(&file, None, &entry).unwrap(), "off");
        fs::write(&file, b"ours").unwrap();
        assert_eq!(status(&file, None, &entry).unwrap(), "conflict");
        assert_eq!(status(&file, Some(&record), &entry).unwrap(), "on");
        assert_eq!(status(&file, Some(&record), tmp.path()).unwrap(), "moved");
        fs::write(&file, b"other").unwrap();
        assert_eq!(status(&file, Some(&record), &entry).unwrap(), "conflict");
    }
}
