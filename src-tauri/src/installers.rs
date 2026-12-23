use super::component_removal::Component;
use motion_core::hidmaestro::maintenance::{self, Job, Progress};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};
use tauri::AppHandle;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InstallResult {
    pub cancelled: bool,
    pub reboot_required: bool,
    pub exit_code: u32,
}
fn verify(path: &Path, sha256: &str) -> Result<File, String> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1); // FILE_SHARE_READ: hold the verified file through installation.
    }
    let mut file = options
        .open(path)
        .map_err(|e| format!("Bundled engine was not found: {e}"))?;
    let mut digest = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let size = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if size == 0 {
            break;
        }
        digest.update(&buffer[..size]);
    }
    if format!("{:x}", digest.finalize()) != sha256 {
        return Err("Bundled engine checksum mismatch. Reinstall Motion Studio.".into());
    }
    Ok(file)
}
pub(super) fn result(code: u32) -> Result<InstallResult, String> {
    match code {
        0 => Ok(InstallResult {cancelled:false,reboot_required:false,exit_code:code}),
        3010 | 1641 => Ok(InstallResult {cancelled:false,reboot_required:true,exit_code:code}),
        1223 | 1602 | 0x80070642 => Ok(InstallResult {cancelled:true,reboot_required:false,exit_code:code}),
        _ => Err(format!("Driver installer exited with code {code} (0x{code:08X}). Check the installer message and try again.")),
    }
}
pub fn runtime_hash(name: &str) -> Result<String, String> {
    #[cfg(debug_assertions)]
    const ENGINE_MANIFEST: &str =
        include_str!("../../target/studio-dev-runtime/runtime-manifest.json");
    #[cfg(not(debug_assertions))]
    const ENGINE_MANIFEST: &str = include_str!("../resources/runtime-manifest.json");
    let manifest: serde_json::Value =
        serde_json::from_str(ENGINE_MANIFEST).map_err(|e| e.to_string())?;
    manifest["files"]
        .as_array()
        .and_then(|files| files.iter().find(|f| f["name"] == name))
        .and_then(|f| f["sha256"].as_str())
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .map(str::to_owned)
        .ok_or_else(|| "Engine integrity manifest is missing".into())
}
pub fn verify_engine(path: &Path) -> Result<File, String> {
    let sha256 = runtime_hash("motion-engine.exe")?;
    verify(path, &sha256)
}
pub fn verify_probe(path: &Path) -> Result<File, String> {
    verify(path, &runtime_hash("motion-probe.exe")?)
}

// Called with the component lock held. The parent locks the engine image and
// the elevated peer stages and verifies each payload from its own manifest.
pub(super) fn maintain(
    app: &AppHandle,
    jobs: &[Job],
    notify: impl FnMut(Progress),
) -> Result<InstallResult, String> {
    let path = super::runtime::engine_path(app)?;
    maintain_at(&path, jobs, notify)
}

pub(super) fn maintain_at(
    path: &Path,
    jobs: &[Job],
    mut notify: impl FnMut(Progress),
) -> Result<InstallResult, String> {
    let _verified = verify_engine(path)?;
    let mut code = 0;
    let operation = maintenance::run(path, jobs, |step| {
        if let Some(exit) = step.exit_code {
            if exit != 0 {
                code = exit;
            }
        }
        notify(step);
    });
    match operation {
        Ok(()) => result(code),
        Err(e) if e.to_string().contains("已取消 Windows 管理员授权") => result(1223),
        Err(e) => Err(format!("{e:#}")),
    }
}

pub fn install(
    app: &AppHandle,
    kinds: &[Component],
    repair: bool,
    mut notify: impl FnMut(Progress),
) -> Result<InstallResult, String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("Bundled drivers require Windows x64".into());
    }
    if kinds.is_empty() || kinds.len() > 3 || (repair && kinds.len() != 1) {
        return Err("Invalid component maintenance plan".into());
    }
    let _gate = super::components::GATE
        .lock()
        .map_err(|_| "Component control lock failed")?;
    let mut jobs = Vec::new();
    for (i, &kind) in kinds.iter().enumerate() {
        if kinds[..i].contains(&kind) || kind == Component::Vigem {
            return Err("Invalid component selection".into());
        }
        // Recheck under the application lock after observation has stopped.
        let (info, removal) = kind.inspect();
        if info.status == "restart_required" {
            return result(3010);
        }
        if repair {
            match (kind, removal) {
                (Component::HidMaestro, Some(super::component_removal::Removal::HidMaestro)) => {
                    jobs.push(Job::RepairHidmaestro)
                }
                (Component::Usbip, Some(super::component_removal::Removal::Usbip)) => {
                    jobs.push(Job::RepairUsbip)
                }
                _ => return Err("组件来源或状态已变化，请重新检测。".into()),
            }
        } else if info.status == "missing" {
            jobs.push(match kind {
                Component::HidMaestro => Job::Hidmaestro,
                Component::HidHide => Job::Hidhide,
                Component::Usbip => Job::Usbip,
                Component::Vigem => unreachable!(),
            });
        } else if info.status != "running" {
            return Err(info
                .error
                .unwrap_or_else(|| "已有组件未就绪，请先修复或重启 Windows。".into()));
        }
    }
    if jobs.is_empty() {
        return result(0);
    }
    maintain(app, &jobs, &mut notify)
}

#[cfg(windows)]
pub(super) fn msi_product(id: uuid::Uuid, repair:bool) -> Result<InstallResult, String> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
    let mut directory = [0u16; 32768];
    let len =
        unsafe { GetSystemDirectoryW(directory.as_mut_ptr(), directory.len() as u32) } as usize;
    if len == 0 || len >= directory.len() {
        return Err("Windows system directory unavailable".into());
    }
    let exe = std::path::PathBuf::from(OsString::from_wide(&directory[..len])).join("msiexec.exe");
    let code = id.braced().to_string().to_ascii_uppercase();
    // Let Windows Installer resolve the registered product and request its own
    // privileges, just as it does from Installed apps.
    let action = if repair { "/fa" } else { "/x" };
    launch(&exe, &format!("{action} {code} /norestart"), "open").and_then(result)
}
#[cfg(not(windows))]
pub(super) fn msi_product(_: uuid::Uuid, _:bool) -> Result<InstallResult, String> {
    Err("Driver removal requires Windows".into())
}

pub(super) fn usbip_uninstaller(path: &Path) -> Result<InstallResult, String> {
    // Keep Inno Setup interactive. It uses the same nonzero outcome for a
    // cancelled prompt and a fatal error. Only report success after rechecking.
    match launch(path, "/NORESTART", "open")? {
        code @ (0 | 1223) => result(code),
        code => Err(format!("USB/IP 卸载已取消或未完成（{code}），请重新检测。")),
    }
}

#[cfg(windows)]
fn launch(path: &Path, arguments: &str, verb: &str) -> Result<u32, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED, WAIT_OBJECT_0},
        System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE},
        UI::{
            Shell::{
                ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    };
    let file: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let folder: Vec<u16> = path
        .parent()
        .ok_or("Invalid driver installer location")?
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let verb: Vec<u16> = verb.encode_utf16().chain(Some(0)).collect();
    let parameters: Vec<u16> = arguments.encode_utf16().chain(Some(0)).collect();
    unsafe {
        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = std::mem::size_of_val(&info) as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = parameters.as_ptr();
        info.lpDirectory = folder.as_ptr();
        info.nShow = SW_SHOWNORMAL;
        if ShellExecuteExW(&mut info) == 0 {
            let code = GetLastError();
            return if code == ERROR_CANCELLED {
                Ok(code)
            } else {
                Err(format!(
                    "Could not launch driver installer: {}",
                    std::io::Error::from_raw_os_error(code as i32)
                ))
            };
        }
        if info.hProcess.is_null() {
            return Err("Windows did not return an installer process handle".into());
        }
        let waited = WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 0;
        let ok = if waited == WAIT_OBJECT_0 {
            GetExitCodeProcess(info.hProcess, &mut code)
        } else {
            0
        };
        let error = std::io::Error::last_os_error();
        CloseHandle(info.hProcess);
        if ok == 0 {
            return Err(format!(
                "Could not read the driver installer result: {error}"
            ));
        }
        Ok(code)
    }
}
#[cfg(not(windows))]
fn launch(_: &Path, _: &str, _: &str) -> Result<u32, String> {
    Err("Driver installation requires Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_cancel_failure_and_restart() {
        assert!(result(1223).unwrap().cancelled);
        assert!(result(1602).unwrap().cancelled);
        assert!(result(3010).unwrap().reboot_required);
        assert!(!result(0).unwrap().reboot_required);
        assert!(result(1603).is_err());
    }
    #[test]
    fn refuses_an_existing_file_with_the_wrong_hash() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("drivers/manifest.json");
        assert!(verify(&path, &"0".repeat(64))
            .unwrap_err()
            .contains("checksum"));
    }
}
