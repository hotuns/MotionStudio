//! Per-instance UpperFilters for the owned VHCI root hub only.
use super::*;
use windows_sys::Win32::{
    Storage::FileSystem::{MoveFileExW, MOVEFILE_DELAY_UNTIL_REBOOT},
    System::Services::*,
};

const SERVICE: &str = "MotionStudioUsbipFilter";
const IMAGE: &str = "MotionStudioUsbipFilter_b93a5fc3.sys";
const BINARY: &str = r"\SystemRoot\System32\drivers\MotionStudioUsbipFilter_b93a5fc3.sys";
const FILTER: &str = "usbip2_filter.sys";

fn stack(hub: u32) -> Result<Vec<String>> {
    let mut data = [0u16; 4096];
    let mut len = (data.len() * 2) as u32;
    cm(unsafe {
        CM_Get_DevNode_PropertyW(
            hub,
            &DEVPKEY_Device_Stack,
            &mut 0,
            data.as_mut_ptr().cast(),
            &mut len,
            0,
        )
    })?;
    Ok(multi(&data))
}
pub(super) fn active(hub: u32) -> Result<bool> {
    let layers = stack(hub)?;
    Ok([SERVICE, "usbip2_filter", "HIDMaestroUsbipFilter"]
        .iter()
        .any(|s| contains(&layers, &format!(r"\Driver\{s}"))))
}
fn upper(hub: u32) -> Result<Vec<String>> {
    let mut data = [0u16; 4096];
    let mut len = (data.len() * 2) as u32;
    let mut kind = 0;
    let rc = unsafe {
        CM_Get_DevNode_Registry_PropertyW(
            hub,
            CM_DRP_UPPERFILTERS,
            &mut kind,
            data.as_mut_ptr().cast(),
            &mut len,
            0,
        )
    };
    if rc == CR_NO_SUCH_VALUE {
        return Ok(vec![]);
    }
    cm(rc)?;
    ensure!(kind == REG_MULTI_SZ, "Unexpected UpperFilters value");
    Ok(multi(&data))
}
fn set_upper(hub: u32, values: &[String]) -> Result<()> {
    let list = utf16_list(values);
    let (buf, len) = if values.is_empty() {
        (null(), 0)
    } else {
        (list.as_ptr().cast(), (list.len() * 2) as u32)
    };
    cm(unsafe { CM_Set_DevNode_Registry_PropertyW(hub, CM_DRP_UPPERFILTERS, buf, len, 0) })
}

struct Service(SC_HANDLE);
impl Drop for Service {
    fn drop(&mut self) {
        unsafe {
            CloseServiceHandle(self.0);
        }
    }
}
fn manager() -> Result<Service> {
    let h = unsafe {
        OpenSCManagerW(
            null(),
            null(),
            SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE,
        )
    };
    if h.is_null() {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(Service(h))
}
fn service_image() -> Result<bool> {
    let value = read_reg(
        &format!(r"SYSTEM\CurrentControlSet\Services\{SERVICE}"),
        "ImagePath",
        0,
    )?;
    if let Some(path) = value {
        ensure!(
            path.eq_ignore_ascii_case(BINARY),
            "USB/IP filter service ownership mismatch"
        );
        return Ok(true);
    }
    Ok(false)
}
fn image() -> PathBuf {
    deploy::system32().join("drivers").join(IMAGE)
}
fn ensure_service(staged: &Path) -> Result<()> {
    let exists = service_image()?;
    let dest = image();
    if !dest.try_exists()? {
        // Create a new file in the protected directory. Never replace an
        // existing driver image or inherit staging-directory permissions.
        use std::io::Write;
        let bytes = fs::read(staged)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&dest)?;
        if let Err(error) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(&dest);
            return Err(error.into());
        }
    }
    ensure!(
        matches_payload(&payload(FILTER)?, &fs::read(&dest)?),
        "USB/IP filter image mismatch"
    );
    if !exists {
        let scm = manager()?;
        let handle = unsafe {
            CreateServiceW(
                scm.0,
                wide(SERVICE).as_ptr(),
                wide("Motion Studio USB/IP hub filter").as_ptr(),
                SERVICE_QUERY_CONFIG,
                SERVICE_KERNEL_DRIVER,
                SERVICE_DEMAND_START,
                SERVICE_ERROR_NORMAL,
                wide(BINARY).as_ptr(),
                null(),
                null_mut(),
                null(),
                null(),
                null(),
            )
        };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error().into());
        }
        drop(Service(handle));
    }
    Ok(())
}

fn restart_idle_hub(host: u32, hub: u32) -> Result<bool> {
    ensure!(root_hub(host)? == Some(hub), "USB/IP hub changed");
    if child(hub)?.is_some()
        || (vhci::is_available() && !vhci::imported().is_ok_and(|devices| devices.is_empty()))
    {
        return Ok(false);
    }
    let status = std::process::Command::new(deploy::system32().join("pnputil.exe"))
        .creation_flags(0x08000000)
        .args(["/restart-device", &dev_id(hub)?])
        .output()?
        .status;
    if status.code() == Some(3010) {
        return Ok(false);
    }
    ensure!(
        status.success(),
        "Virtual USB hub restart failed ({status})"
    );
    Ok(true)
}
pub(super) fn attach(host: u32, hub: u32, staged: &Path) -> Result<bool> {
    if active(hub)? {
        return Ok(false);
    }
    let original = upper(hub)?;
    if contains(&original, "usbip2_filter") || contains(&original, "HIDMaestroUsbipFilter") {
        // A shared filter is already configured. Do not stack a second one.
        return Ok(true);
    }
    ensure_service(staged)?;
    let mut next = original.clone();
    if !contains(&next, SERVICE) {
        next.push(SERVICE.into());
    }
    ensure!(
        root_hub(host)? == Some(hub) && upper(hub)? == original,
        "USB/IP hub configuration changed"
    );
    set_upper(hub, &next)?;
    let result = (|| -> Result<bool> {
        if !restart_idle_hub(host, hub)? {
            return Ok(true);
        }
        // PnP can briefly report the old, started hub while the new stack
        // enumerates. Re-read the child of our own controller each time.
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            if let Some(current) = root_hub(host)? {
                if started(current) && active(current).unwrap_or(false) {
                    return Ok(false);
                }
            }
            ensure!(
                Instant::now() < deadline,
                "USB/IP 触觉音频驱动未加载，请检查系统驱动签名和兼容性。"
            );
            sleep(Duration::from_millis(100));
        }
    })();
    if result.is_err() {
        // Revert our entry alone, even if another installer added a filter.
        if let Ok(Some(same)) = root_hub(host) {
            let mut list = upper(same)?;
            list.retain(|s| !s.eq_ignore_ascii_case(SERVICE));
            set_upper(same, &list)?;
            let _ = restart_idle_hub(host, same);
        }
    }
    result
}
pub(super) fn remove() -> Result<bool> {
    let dest = image();
    if dest.try_exists()? {
        ensure!(
            matches_payload(&payload(FILTER)?, &fs::read(&dest)?),
            "USB/IP filter image mismatch"
        );
    }
    let mut reboot = false;
    if service_image()? {
        let scm = manager()?;
        let h = unsafe {
            OpenServiceW(
                scm.0,
                wide(SERVICE).as_ptr(),
                0x10000 | SERVICE_QUERY_STATUS,
            )
        };
        if h.is_null() {
            match unsafe { GetLastError() } {
                ERROR_SERVICE_MARKED_FOR_DELETE => reboot = true,
                ERROR_SERVICE_DOES_NOT_EXIST => {}
                code => checked(code)?,
            }
        } else {
            let service = Service(h);
            let mut status = SERVICE_STATUS::default();
            win(unsafe { QueryServiceStatus(service.0, &mut status) })?;
            reboot = status.dwCurrentState != SERVICE_STOPPED;
            win(unsafe { DeleteService(service.0) })?;
        }
    }
    if let Err(e) = fs::remove_file(&dest) {
        if e.kind() != std::io::ErrorKind::NotFound {
            let path: Vec<_> = dest.as_os_str().encode_wide().chain(Some(0)).collect();
            win(unsafe { MoveFileExW(path.as_ptr(), null(), MOVEFILE_DELAY_UNTIL_REBOOT) })?;
            reboot = true;
        }
    }
    Ok(reboot)
}
