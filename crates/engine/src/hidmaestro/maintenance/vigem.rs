//! Cleanup for legacy, driver-only ViGEmBus installations. The UAC helper
//! resolves package names again and never accepts a device ID or INF over IPC.
use super::pnp::*;
use super::*;
use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::Devices::{
    DeviceAndDriverInstallation::*,
    Properties::{DEVPKEY_Device_DriverInfPath, DEVPROP_TYPE_STRING},
};

const HARDWARE: &str = r"Nefarius\ViGEmBus\Gen1";
const INF: &str = "vigembus.inf";

fn matches_inf(bytes: &[u8]) -> bool {
    let text = if let Some(utf16) = bytes.strip_prefix(&[0xff, 0xfe]) {
        let units: Vec<_> = utf16
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    };
    let fields: Vec<_> = text
        .lines()
        .map(|line| {
            let field = line.split(';').next().unwrap_or_default();
            field
                .split_ascii_whitespace()
                .collect::<String>()
                .to_ascii_lowercase()
        })
        .collect();
    fields
        .iter()
        .any(|line| line == "classguid={4d36e97d-e325-11ce-bfc1-08002be10318}")
        && fields
            .iter()
            .any(|line| line.starts_with("addservice=vigembus,"))
        && fields
            .iter()
            .any(|line| line.ends_with(r",nefarius\vigembus\gen1"))
        && fields
            .iter()
            .any(|line| line.starts_with("servicebinary=") && line.ends_with(r"\vigembus.sys"))
}

// SetupAPI maps the original DriverStore INF to its machine-specific OEM
// name. This also works after the bus node has already been uninstalled.
fn published_name(inf: &Path) -> Result<Option<String>> {
    let path: Vec<_> = inf.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut target = [0u16; 1024];
    let ok = unsafe {
        SetupGetInfPublishedNameW(
            path.as_ptr(),
            target.as_mut_ptr(),
            target.len() as u32,
            null_mut(),
        )
    };
    if ok == 0
        && matches!(
            unsafe { GetLastError() },
            ERROR_FILE_NOT_FOUND | ERROR_NOT_FOUND
        )
    {
        return Ok(None);
    }
    win(ok)?;
    // SetupAPI can return just "oem7.inf". Resolve the validated basename
    // against the Windows INF directory even when the caller is elevated.
    let name = Path::new(&string(&target))
        .file_name()
        .context("Missing ViGEmBus OEM name")?
        .to_string_lossy()
        .to_ascii_lowercase();
    let published = oem_inf_path(&name)?;
    let bytes = fs::read(inf)?;
    let published_bytes = fs::read(&published).with_context(|| published.display().to_string())?;
    ensure!(
        matches_inf(&bytes) && published_bytes == bytes,
        "无法确认 ViGEmBus 驱动包的身份，请重新检测。"
    );
    Ok(Some(name))
}

pub fn packages() -> Result<Vec<String>> {
    let store = deploy::system32().join(r"DriverStore\FileRepository");
    let mut packages = Vec::new();
    for entry in fs::read_dir(store)? {
        let entry = entry?;
        if !entry
            .file_name()
            .to_string_lossy()
            .to_ascii_lowercase()
            .starts_with("vigembus.inf_")
        {
            continue;
        }
        let inf = entry.path().join(INF);
        if inf.try_exists()? {
            if let Some(name) = published_name(&inf)? {
                packages.push(name);
            }
        }
    }
    packages.sort();
    packages.dedup();
    Ok(packages)
}

fn check_bus(devices: &Devices, bus: &SP_DEVINFO_DATA, packages: &[String]) -> Result<()> {
    let mut inf = [0u16; 256];
    let mut kind = 0;
    win(unsafe {
        SetupDiGetDevicePropertyW(
            devices.0,
            bus,
            &DEVPKEY_Device_DriverInfPath,
            &mut kind,
            inf.as_mut_ptr().cast(),
            (inf.len() * 2) as u32,
            null_mut(),
            0,
        )
    })?;
    ensure!(
        kind == DEVPROP_TYPE_STRING && contains(packages, &string(&inf)),
        "ViGEmBus 设备绑定的驱动包已改变，请重新检测。"
    );
    ensure!(
        child(bus.DevInst)?.is_none(),
        "ViGEmBus 仍有虚拟手柄在使用，请先退出使用它的软件。"
    );
    Ok(())
}

pub(super) fn remove() -> Result<u32> {
    let installed = packages()?;
    ensure!(
        !installed.is_empty(),
        "未找到可卸载的 ViGEmBus 驱动包，请重新检测。"
    );
    let devices = Devices::roots()?;
    let buses = devices.matching_roots(HARDWARE)?;
    for (bus, _) in &buses {
        check_bus(&devices, bus, &installed)?;
    }
    let mut reboot = false;
    for (bus, _) in buses {
        check_bus(&devices, &bus, &installed)?;
        let mut pending = 0;
        win(unsafe { DiUninstallDevice(null_mut(), devices.0, &bus, 0, &mut pending) })?;
        reboot |= pending != 0;
    }
    drop(devices);
    for name in installed {
        // Re-resolve after device removal. An OEM number can be reused.
        if !packages()?.contains(&name) {
            continue;
        }
        // Without SUOI_FORCEDELETE, Windows rejects packages still in use.
        let ok = unsafe { SetupUninstallOEMInfW(wide(&name).as_ptr(), 0, null()) };
        if ok == 0 && reboot && unsafe { GetLastError() } == ERROR_INF_IN_USE_BY_DEVICES {
            return Ok(3010);
        }
        win(ok).with_context(|| format!("Windows 无法卸载 ViGEmBus 驱动包 {name}"))?;
    }
    Ok(if reboot { 3010 } else { 0 })
}
