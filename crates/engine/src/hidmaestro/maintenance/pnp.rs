//! SetupAPI helpers for root-enumerated virtual controllers.
use super::*;
use windows_sys::Win32::Devices::DeviceAndDriverInstallation::*;

pub(super) fn string(buf: &[u16]) -> String {
    String::from_utf16_lossy(buf.split(|&c| c == 0).next().unwrap_or_default())
}
pub(super) fn multi(buf: &[u16]) -> Vec<String> {
    buf.split(|&c| c == 0)
        .take_while(|v| !v.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}
pub(super) fn contains(values: &[String], value: &str) -> bool {
    values.iter().any(|s| s.eq_ignore_ascii_case(value))
}
pub(super) fn win(ok: i32) -> Result<()> {
    if ok == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
pub(super) fn cm(code: u32) -> Result<()> {
    ensure!(code == CR_SUCCESS, "Configuration Manager error 0x{code:X}");
    Ok(())
}
pub(super) struct Devices(pub(super) HDEVINFO);
impl Drop for Devices {
    fn drop(&mut self) {
        unsafe {
            SetupDiDestroyDeviceInfoList(self.0);
        }
    }
}
pub(super) fn info() -> SP_DEVINFO_DATA {
    SP_DEVINFO_DATA {
        cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32,
        ..Default::default()
    }
}
impl Devices {
    pub(super) fn roots() -> Result<Self> {
        let handle = unsafe {
            SetupDiGetClassDevsW(null(), wide("ROOT").as_ptr(), null_mut(), DIGCF_ALLCLASSES)
        };
        ensure!(
            handle != -1,
            "Enumerating root devices failed: {}",
            std::io::Error::last_os_error()
        );
        Ok(Self(handle))
    }
    pub(super) fn matching_roots(
        &self,
        hardware: &str,
    ) -> Result<Vec<(SP_DEVINFO_DATA, Vec<String>)>> {
        let mut matches = Vec::new();
        for i in 0.. {
            let mut data = info();
            if unsafe { SetupDiEnumDeviceInfo(self.0, i, &mut data) } == 0 {
                if unsafe { GetLastError() } == ERROR_NO_MORE_ITEMS {
                    break;
                }
                return Err(std::io::Error::last_os_error().into());
            }
            let mut buf = [0u16; 2048];
            if unsafe {
                SetupDiGetDeviceRegistryPropertyW(
                    self.0,
                    &data,
                    SPDRP_HARDWAREID,
                    null_mut(),
                    buf.as_mut_ptr().cast(),
                    (buf.len() * 2) as u32,
                    null_mut(),
                )
            } == 0
            {
                if matches!(
                    unsafe { GetLastError() },
                    ERROR_INVALID_DATA | ERROR_NOT_FOUND
                ) {
                    continue;
                }
                return Err(std::io::Error::last_os_error().into());
            }
            let ids = multi(&buf);
            if contains(&ids, hardware) {
                matches.push((data, ids));
            }
        }
        Ok(matches)
    }
}

pub(super) fn child(node: u32) -> Result<Option<u32>> {
    let mut id = 0;
    let rc = unsafe { CM_Get_Child(&mut id, node, 0) };
    if rc == CR_NO_SUCH_DEVNODE {
        return Ok(None);
    }
    cm(rc)?;
    Ok(Some(id))
}

pub(super) fn oem_name(s: &str) -> bool {
    s.strip_prefix("oem")
        .and_then(|s| s.strip_suffix(".inf"))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

pub(super) fn oem_inf_path(name: &str) -> Result<PathBuf> {
    ensure!(oem_name(name), "Invalid OEM driver name");
    Ok(deploy::system32()
        .parent()
        .context("Missing Windows directory")?
        .join("INF")
        .join(name))
}
