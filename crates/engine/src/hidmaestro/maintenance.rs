//! Narrow maintenance protocol. The authenticated parent supplies only fixed
//! operations. No paths, command lines, package names or registry keys cross IPC.
mod pnp;
mod usbip;
mod vigem;
pub use usbip::inventory as usbip_inventory;
pub use usbip::require_idle as require_usbip_idle;
pub use vigem::packages as vigem_packages;

use super::{
    helper,
    transport::{OutputLease, Pipe, Process},
    HelperMode, Reply,
};
use anyhow::{bail, ensure, Context, Result};
use flexinput_hidmaestro::deploy::{self, StagingDir};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    time::Duration,
};
use windows_sys::Win32::{Foundation::*, System::Registry::*};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Job {
    Hidmaestro,
    Hidhide,
    Usbip,
    RepairHidmaestro,
    RemoveHidmaestro,
    RemoveOwnedHidmaestro,
    RepairUsbip,
    RemoveUsbip,
    RemoveVigemDriver,
}
impl Job {
    pub fn name(self) -> &'static str {
        match self {
            Self::Hidmaestro
            | Self::RemoveHidmaestro
            | Self::RemoveOwnedHidmaestro
            | Self::RepairHidmaestro => "hidmaestro",
            Self::Hidhide => "hidhide",
            Self::Usbip | Self::RemoveUsbip | Self::RepairUsbip => "usbip",
            Self::RemoveVigemDriver => "vigem",
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Progress {
    pub kind: String,
    pub index: usize,
    pub total: usize,
    pub exit_code: Option<u32>,
}

fn validate(jobs: &[Job]) -> Result<()> {
    ensure!((1..=3).contains(&jobs.len()), "Invalid maintenance plan");
    if jobs.len() > 1 {
        for (index, job) in jobs.iter().enumerate() {
            ensure!(
                matches!(job, Job::Hidmaestro | Job::Hidhide | Job::Usbip)
                    && !jobs[..index].contains(job),
                "Only distinct installs can be combined"
            );
        }
    }
    Ok(())
}

pub fn run(exe: &Path, jobs: &[Job], mut progress: impl FnMut(Progress)) -> Result<()> {
    validate(jobs)?;
    let (mut pipe, child, _) = super::connect_helper(exe, HelperMode::Maintain)?;
    pipe.send(&jobs)?;
    loop {
        // Keep the caller's maintenance lock until the OS operation finishes.
        match pipe.receive_until(&child, None)? {
            Reply::Progress { step } => progress(step),
            Reply::Ok => return Ok(()),
            Reply::Error { message } => bail!("{message}"),
            _ => bail!("Invalid maintenance reply"),
        }
    }
}

pub(super) fn serve(pipe: &mut Pipe, parent: &Process) -> Result<()> {
    let jobs: Vec<Job> = pipe.receive(parent, Duration::from_secs(5))?;
    validate(&jobs)?;
    ensure!(
        std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_none(),
        "Driver changes disabled"
    );
    let _lease = OutputLease::acquire()?;
    for (i, &job) in jobs.iter().enumerate() {
        ensure!(parent.alive(), "Maintenance client closed");
        let mut step = Progress {
            kind: job.name().into(),
            index: i + 1,
            total: jobs.len(),
            exit_code: None,
        };
        pipe.send(&Reply::Progress { step: step.clone() })?;
        let code = execute(job).with_context(|| format!("{} 组件操作失败", job.name()))?;
        if matches!(code, 3010 | 1641) {
            mark_restart(job.name())?;
        }
        step.exit_code = Some(code);
        pipe.send(&Reply::Progress { step })?;
        if !matches!(code, 0 | 3010) {
            break;
        }
    }
    pipe.send(&Reply::Ok)
}

fn execute(job: Job) -> Result<u32> {
    if pending_restart(job.name()) {
        return Ok(3010);
    }
    match job {
        Job::Hidmaestro
        | Job::RepairHidmaestro
        | Job::RemoveHidmaestro
        | Job::RemoveOwnedHidmaestro => {
            if job == Job::RemoveOwnedHidmaestro {
                ensure!(owns_hidmaestro(), "HIDMaestro ownership changed");
            }
            if job != Job::Hidmaestro {
                helper::remove_idle_driver()?;
                let _ = ownership::write(None);
                if job != Job::RepairHidmaestro {
                    return Ok(0);
                }
            }
            // Force reinstall is never selected by the automatic installation plan.
            if deploy::ensure_driver_installed()? {
                // Missing receipts must never cause an external install to be claimed.
                let _ = ownership::write(ownership::fingerprint());
            }
            super::probe()?;
            Ok(0)
        }
        Job::Hidhide => install_hidhide(),
        Job::Usbip | Job::RepairUsbip => usbip::install(job == Job::RepairUsbip),
        Job::RemoveUsbip => usbip::remove(),
        Job::RemoveVigemDriver => vigem::remove(),
    }
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}
fn checked(code: u32) -> Result<()> {
    if code != ERROR_SUCCESS {
        return Err(std::io::Error::from_raw_os_error(code as i32).into());
    }
    Ok(())
}
mod ownership;
pub use ownership::owns_hidmaestro;

const RESTART: &str = r"SOFTWARE\MotionStudio\PendingRestart";
pub fn pending_restart(name: &str) -> bool {
    let mut n = 0;
    unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            wide(RESTART).as_ptr(),
            wide(name).as_ptr(),
            RRF_RT_REG_DWORD,
            null_mut(),
            null_mut(),
            &mut n,
        ) == ERROR_SUCCESS
    }
}
// A volatile subkey survives an application restart, but not a Windows reboot.
fn mark_restart(name: &str) -> Result<()> {
    let mut key = null_mut();
    unsafe {
        checked(RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            wide(RESTART).as_ptr(),
            0,
            null(),
            REG_OPTION_VOLATILE,
            KEY_SET_VALUE,
            null(),
            &mut key,
            null_mut(),
        ))?;
        let code = RegSetValueExW(
            key,
            wide(name).as_ptr(),
            0,
            REG_DWORD,
            1u32.to_le_bytes().as_ptr(),
            4,
        );
        RegCloseKey(key);
        checked(code)
    }
}

const MANIFEST: &str = include_str!("../../../../src-tauri/drivers/manifest.json");

// The USB/IP release number and the Windows driver's DriverVer can differ.
pub fn bundled_output_versions() -> std::collections::BTreeMap<&'static str, String> {
    let usbip: &[u8] = include_bytes!("../../../../src-tauri/drivers/usbip/usbip2_ude.inf");
    [
        ("hidmaestro", deploy::payload::HIDMAESTRO_INF),
        ("usbip", usbip),
    ]
    .into_iter()
    .filter_map(|(kind, inf)| {
        super::install::inf_driver_version(inf).map(|version| (kind, version))
    })
    .collect()
}

#[derive(Deserialize)]
struct Payload {
    file: String,
    size: u64,
    sha256: String,
}
fn payload(name: &str) -> Result<Payload> {
    let manifest: serde_json::Value = serde_json::from_str(MANIFEST)?;
    let entry = if name == "hidhide" {
        &manifest["installers"]["hidhide"]
    } else {
        manifest["usbip"]["files"]
            .as_array()
            .context("Invalid USB/IP manifest")?
            .iter()
            .find(|v| v["file"] == format!("usbip/{name}"))
            .context("Missing USB/IP payload")?
    };
    Ok(serde_json::from_value(entry.clone())?)
}

fn stage(dir: &StagingDir, name: &str) -> Result<PathBuf> {
    let entry = payload(name)?;
    let root = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/drivers")
    } else {
        std::env::current_exe()?
            .parent()
            .and_then(Path::parent)
            .context("Invalid runtime directory")?
            .join("drivers")
    };
    let path = root.join(&entry.file);
    let mut bytes = Vec::new();
    fs::File::open(&path)?
        .take(entry.size + 1)
        .read_to_end(&mut bytes)?;
    ensure!(
        matches_payload(&entry, &bytes),
        "组件文件校验失败，请重新安装 Motion Studio。"
    );
    // Only use verified bytes from the private staging directory after this point.
    let staged = dir
        .path()
        .join(path.file_name().context("Invalid driver path")?);
    fs::write(&staged, bytes)?;
    Ok(staged)
}
fn matches_payload(entry: &Payload, bytes: &[u8]) -> bool {
    bytes.len() as u64 == entry.size && format!("{:x}", Sha256::digest(bytes)) == entry.sha256
}
fn install_hidhide() -> Result<u32> {
    let stage_dir = StagingDir::create()?;
    let installer = stage(&stage_dir, "hidhide")?;
    let log = stage_dir.path().join("HidHide.log");
    let result = std::process::Command::new(installer)
        .current_dir(stage_dir.path())
        .creation_flags(0x08000000)
        .args(["/exenoui", "/qn", "/norestart", "/L*V"])
        .arg(&log)
        .status()?;
    let code = result
        .code()
        .context("HidHide installer ended unexpectedly")? as u32;
    if !matches!(code, 0 | 3010 | 1641 | 1223 | 1602 | 0x80070642) {
        // Do not let an elevated bootstrapper write to a user-controlled log path.
        let detail = fs::read(&log)
            .ok()
            .map(|raw| {
                let text = if raw.starts_with(&[0xff, 0xfe]) {
                    String::from_utf16_lossy(
                        &raw[2..]
                            .chunks_exact(2)
                            .map(|s| u16::from_le_bytes([s[0], s[1]]))
                            .collect::<Vec<_>>(),
                    )
                } else {
                    String::from_utf8_lossy(&raw).into_owned()
                };
                text.lines()
                    .filter(|line| line.contains("Error ") || line.contains("错误 "))
                    .last()
                    .unwrap_or("")
                    .chars()
                    .take(240)
                    .collect::<String>()
            })
            .unwrap_or_default();
        bail!("HidHide 安装失败 (0x{code:08X}) {detail}");
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_fixed_distinct_installs_can_share_a_prompt() {
        assert!(validate(&[Job::Hidmaestro, Job::Usbip, Job::Hidhide]).is_ok());
        for jobs in [
            vec![],
            vec![Job::Usbip, Job::Usbip],
            vec![Job::RemoveUsbip, Job::Hidhide],
            vec![Job::RepairHidmaestro, Job::Usbip],
        ] {
            assert!(validate(&jobs).is_err());
        }
        assert!(serde_json::from_str::<Job>(r#""vigem""#).is_err());
        assert!(serde_json::from_str::<Job>(r#"{"path":"foreign.exe"}"#).is_err());
    }
}
