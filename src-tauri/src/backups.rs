//! Both editions use the same document-only transaction. Never move the source
//! workspace, plugin binaries, machine integration, WebView or driver state.
use crate::distribution::Layout;
use anyhow::{ensure, Context, Result};
use motion_core::storage::{atomic_write, read_small, Settings, Store};
use serde::Serialize;
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};

const ITEMS: [&str; 8] = [
    "profiles",
    "personal",
    "history",
    "settings.json",
    "settings.json.bak",
    "initialized",
    "passthrough-presets-v1",
    "filter-library.json",
];

pub struct Archive {
    data: PathBuf,
    root: PathBuf,
}

#[derive(Serialize)]
pub struct Backup {
    id: String,
    time: u64,
}

fn valid(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn plain(p: &Path) -> Result<fs::Metadata> {
    let m = fs::symlink_metadata(p)?;
    ensure!(m.file_attributes() & 0x400 == 0, "Linked path in backup");
    Ok(m)
}

fn copy(src: &Path, dst: &Path, depth: usize) -> Result<()> {
    let meta = plain(src)?;
    if meta.is_file() {
        if depth == 0
            || ["json", "toml", "bak"]
                .iter()
                .any(|ext| src.extension().is_some_and(|s| s == *ext))
        {
            fs::copy(src, dst)?;
        }
    } else {
        ensure!(meta.is_dir() && depth < 2, "Invalid backup directory");
        fs::create_dir(dst)?;
        for entry in fs::read_dir(src)? {
            let item = entry?;
            copy(&item.path(), &dst.join(item.file_name()), depth + 1)?;
        }
    }
    Ok(())
}

// Accept a portable root, its Data folder, or Data/Studio. The user picks
// the directory in a native dialog. Never start a program from that folder.
pub fn portable_source(folder: &Path) -> Result<PathBuf> {
    for base in folder.ancestors().take(3) {
        if base.join(portable_launcher::FLAG).is_file() {
            let data = base.join("Data");
            let studio = data.join("Studio");
            if folder == base || folder == data || folder == studio {
                for dir in [base, &data, &studio] {
                    ensure!(plain(dir)?.is_dir(), "Invalid portable directory");
                }
                return Ok(studio);
            }
        }
    }
    anyhow::bail!("请选择包含 portable.flag 和 Data 的便携版根目录。")
}

fn validate_migration(path: &Path) -> Result<()> {
    // Store::open seeds a new workspace, so use read-only profile parsing here.
    let store = Store {
        root: path.to_owned(),
    };
    ensure!(
        path.join("initialized").is_file() && path.join("settings.json").is_file(),
        "便携版数据不完整，请先在便携版中保存配置。"
    );
    let settings: Settings = serde_json::from_str(&read_small(&path.join("settings.json"))?)?;
    settings.validate()?;
    let ids = store.profile_ids()?;
    ensure!(!ids.is_empty(), "便携版没有可迁移的游戏配置。");
    for id in ids {
        store
            .load(&id)
            .with_context(|| format!("Invalid profile: {id}"))?;
    }
    for name in ["filter-library.json", "personal/reports.json"] {
        let p = path.join(name);
        if p.try_exists()? {
            serde_json::from_reader::<_, serde_json::Value>(fs::File::open(p)?)?;
        }
    }
    Ok(())
}

impl Archive {
    pub fn portable(l: &Layout) -> Result<Self> {
        ensure!(l.managed(), "Portable mode required");
        Ok(Self {
            root: l.root().join("Data"),
            data: l.root().join("Data/Studio"),
        })
    }
    pub fn installed(data: &Path) -> Self {
        Self {
            data: data.to_owned(),
            root: data.join("Migration"),
        }
    }
    fn base(&self) -> PathBuf {
        self.root.join("Backups")
    }
    fn pending(&self) -> PathBuf {
        self.root.join("restore.json")
    }

    fn snapshot(&self, src: &Path, migrating: bool) -> Result<String> {
        ensure!(
            plain(src)?.is_dir() && src.join("profiles").is_dir(),
            "Missing Studio workspace"
        );
        fs::create_dir_all(&self.root)?;
        plain(&self.root)?;
        let base = self.base();
        fs::create_dir_all(&base)?;
        plain(&base)?;
        let dir = tempfile::tempdir_in(&base)?;
        for name in ITEMS {
            let item = src.join(name);
            if item.try_exists()? {
                ensure!(
                    plain(&item)?.is_dir() == matches!(name, "profiles" | "personal" | "history"),
                    "Invalid workspace item"
                );
                copy(&item, &dir.path().join(name), 0)?;
            }
        }
        if migrating {
            validate_migration(dir.path())?;
        }
        // Older portable backups did not capture the filter library.
        if !src.starts_with(&base) || src.join("includes-filters").is_file() {
            fs::write(dir.path().join("includes-filters"), b"1")?;
        }
        let id = uuid::Uuid::new_v4().simple().to_string();
        fs::rename(dir.path(), base.join(&id))?;
        Ok(id)
    }

    pub fn save(&self) -> Result<String> {
        self.snapshot(&self.data, false)
    }

    pub fn list(&self) -> Result<Vec<Backup>> {
        let mut result = Vec::new();
        if self.base().try_exists()? {
            for entry in fs::read_dir(self.base())? {
                let entry = entry?;
                let id = entry.file_name().to_string_lossy().into_owned();
                if valid(&id) && entry.path().join("profiles").is_dir() {
                    result.push(Backup {
                        id,
                        time: entry
                            .metadata()?
                            .modified()?
                            .duration_since(std::time::UNIX_EPOCH)?
                            .as_millis() as u64,
                    });
                }
            }
        }
        result.sort_by_key(|b| std::cmp::Reverse(b.time));
        Ok(result)
    }

    pub fn has_pending(&self) -> Result<bool> {
        Ok(self.pending().try_exists()?)
    }

    pub fn migrate(&self, source: &Path) -> Result<()> {
        ensure!(
            !self.has_pending()?,
            "安装版已有待处理的迁移或恢复，请先启动安装版。"
        );
        ensure!(
            !source.join("pending-game-import.json").try_exists()?
                && !self.data.join("pending-game-import.json").try_exists()?,
            "有未完成的游戏导入，请先重启对应版本。"
        );
        let src = source.canonicalize()?;
        fs::create_dir_all(&self.data)?;
        plain(&self.data)?;
        let dst = self.data.canonicalize()?;
        ensure!(
            !src.starts_with(&dst) && !dst.starts_with(&src),
            "迁移来源和目标目录不能重叠。"
        );
        self.prepare(source, true)
    }

    fn prepare(&self, source: &Path, migrating: bool) -> Result<()> {
        ensure!(!self.has_pending()?, "A restore is already pending");
        let id = self.snapshot(source, migrating)?;
        atomic_write(&self.pending(), id.as_bytes())
    }

    pub fn import(&self, source: &Path) -> Result<()> {
        self.prepare(source, false)
    }
    pub fn restore(&self, id: &str) -> Result<()> {
        ensure!(valid(id), "Invalid backup");
        let src = self.base().join(id);
        self.prepare(&src, false)
    }

    pub fn finish(&self) -> Result<()> {
        if !self.has_pending()? {
            return Ok(());
        }
        plain(&self.root)?;
        plain(&self.base())?;
        plain(&self.pending())?;
        let id = fs::read_to_string(self.pending())?;
        ensure!(valid(&id), "Invalid pending restore");
        let src = self.base().join(&id);
        plain(&src)?;
        fs::create_dir_all(&self.data)?;
        plain(&self.data)?;
        let old = self.base().join(format!("before-{id}"));
        fs::create_dir_all(&old)?;
        plain(&old)?;
        let filters = src.join("includes-filters").is_file();
        if filters {
            atomic_write(&old.join("includes-filters"), b"1")?;
        }
        // Repeat after interruption. Never replace a file already moved aside.
        for name in ITEMS {
            if name == "filter-library.json" && !filters {
                continue;
            }
            let out = self.data.join(name);
            let done = src.join(format!("done-{name}"));
            if out.try_exists()? && !old.join(name).try_exists()? && !done.try_exists()? {
                plain(&out)?;
                fs::rename(&out, old.join(name))?;
            }
            if src.join(name).try_exists()? {
                plain(&src.join(name))?;
                atomic_write(&done, b"1")?;
                fs::rename(src.join(name), &out)?;
            }
        }
        if old.join("profiles").is_dir() {
            fs::rename(
                &old,
                self.base().join(uuid::Uuid::new_v4().simple().to_string()),
            )?;
        } else {
            let _ = fs::remove_file(old.join("includes-filters"));
            let _ = fs::remove_dir(&old);
        }
        fs::remove_file(self.pending())?;
        for name in ITEMS {
            let _ = fs::remove_file(src.join(format!("done-{name}")));
        }
        let _ = fs::remove_file(src.join("includes-filters"));
        let _ = fs::remove_dir(src);
        Ok(())
    }
}

pub fn save(l: &Layout) -> Result<String> {
    Archive::portable(l)?.save()
}

pub fn finish_restore(l: &Layout) -> Result<()> {
    if l.managed() {
        Archive::portable(l)?.finish()?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_preserves_source_and_can_restore_installed_workspace() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let portable = tmp.path().join("portable");
        let source = Store::open(portable.join("Data/Studio"))?.root;
        fs::write(portable.join(portable_launcher::FLAG), b"1")?;
        let installed = Store::open(tmp.path().join("installed"))?.root;
        let archive = Archive::installed(&installed);
        let library = "filter-library.json";
        fs::write(source.join(library), b"[1]")?;
        fs::write(installed.join(library), b"[2]")?;
        fs::write(source.join("integration.json"), b"portable")?;
        fs::write(installed.join("integration.json"), b"installed")?;
        archive.migrate(&portable_source(&portable)?)?;
        assert!(archive.migrate(&source).is_err());
        assert_eq!(fs::read(installed.join(library))?, b"[2]");
        archive.finish()?;
        assert_eq!(fs::read(installed.join(library))?, b"[1]");
        assert_eq!(fs::read(installed.join("integration.json"))?, b"installed");
        archive.restore(&archive.list()?[0].id)?;
        archive.finish()?;
        assert_eq!(fs::read(installed.join(library))?, b"[2]");
        assert_eq!(fs::read(source.join(library))?, b"[1]");
        fs::write(source.join("settings.json"), b"{")?;
        assert!(archive.migrate(&source).is_err());
        assert!(!archive.has_pending()?);
        Ok(())
    }

    #[test]
    fn restore_keeps_machine_files_and_previous_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Data/Studio");
        let l = Layout {
            entry: tmp.path().join("Motion Studio.exe"),
            portable: true,
            development: false,
            data: Some(root.clone()),
        };
        fs::create_dir_all(root.join("profiles")).unwrap();
        let profile = root.join("profiles/test.toml");
        fs::write(&profile, "old").unwrap();
        let arc = Archive::portable(&l).unwrap();
        let id = save(&l).unwrap();
        fs::write(&profile, "new").unwrap();
        fs::write(root.join("integration.json"), "keep").unwrap();
        assert!(arc.restore("../bad").is_err());
        arc.restore(&id).unwrap();
        finish_restore(&l).unwrap();
        assert_eq!(fs::read_to_string(&profile).unwrap(), "old");
        assert_eq!(
            fs::read_to_string(root.join("integration.json")).unwrap(),
            "keep"
        );
        assert_eq!(arc.list().unwrap().len(), 2);
    }
}
