//! Record only a fresh install by our elevated maintenance worker.
//! Replaced, duplicate or unreadable packages invalidate automatic selection.
use super::*;
use flexinput_hidmaestro::install;
use std::os::windows::fs::MetadataExt;

const KEY: &str = r"SOFTWARE\MotionStudio\DriverOwnership";
const VALUE: &str = "HIDMaestro";

pub(super) fn fingerprint() -> Option<[u8; 32]> {
    let names = install::installed_inf_names();
    if names.len() != 2 {
        return None;
    }
    let mut digest = Sha256::new();
    for path in [
        install::installed_inf_path()?,
        install::installed_xusb_inf_path()?,
    ] {
        let meta = fs::metadata(&path).ok()?;
        digest.update(path.file_name()?.to_str()?.to_ascii_lowercase());
        digest.update(meta.creation_time().to_le_bytes());
        digest.update(fs::read(path).ok()?);
    }
    Some(digest.finalize().into())
}

pub fn owns_hidmaestro() -> bool {
    let mut bytes = [0u8; 32];
    let mut size = bytes.len() as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            wide(KEY).as_ptr(),
            wide(VALUE).as_ptr(),
            RRF_RT_REG_BINARY,
            null_mut(),
            bytes.as_mut_ptr().cast(),
            &mut size,
        )
    };
    status == ERROR_SUCCESS && size == 32 && fingerprint() == Some(bytes)
}

pub(super) fn write(value: Option<[u8; 32]>) -> Result<()> {
    let mut key = null_mut();
    unsafe {
        checked(RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            wide(KEY).as_ptr(),
            0,
            null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            null(),
            &mut key,
            null_mut(),
        ))?;
        let status = match value {
            Some(bytes) => {
                RegSetValueExW(key, wide(VALUE).as_ptr(), 0, REG_BINARY, bytes.as_ptr(), 32)
            }
            None => RegDeleteValueW(key, wide(VALUE).as_ptr()),
        };
        RegCloseKey(key);
        checked(status)
    }
}
