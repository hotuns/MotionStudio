//! Minimal usbip-win2 host installation. Based on HIDMaestro 9866baf6
//! UsbipDriverInstaller.{HostController,HubFilter}.cs (MIT). FlexInput owns
//! VHCI discovery/attach and all transport. Never install an extension INF
//! that would add a filter to the machine's physical USB hubs.
mod filter;
use super::pnp::*;
use super::*;
use flexinput_usbip::vhci;
use std::{os::windows::ffi::OsStrExt, thread::sleep, time::Instant};
use windows_sys::Win32::Devices::{
    DeviceAndDriverInstallation::*, Properties::DEVPKEY_Device_Stack,
};

const HARDWARE: &str = r"ROOT\USBIP_WIN2\UDE";
const KEY: &str = r"SOFTWARE\MotionStudio";
const VALUE: &str = "UsbipHost";
const INF: &str = "usbip2_ude.inf";
const OFFICIAL: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{199505b0-b93d-4521-a8c7-897818e0205a}_is1";

#[derive(Serialize, Deserialize)]
struct Receipt {
    token: uuid::Uuid,
    // Only an OEM name newly staged by us qualifies for eventual removal.
    package: Option<String>,
    // The device can disappear on reboot before we can remove its service.
    // Preserve ownership until the user completes cleanup or chooses repair.
    #[serde(default)]
    removing: bool,
}
impl Receipt {
    fn marker(&self) -> String {
        format!(r"ROOT\MOTIONSTUDIO_UDE_{}", self.token.simple())
    }
    fn save(&self) -> Result<()> {
        let value = wide(&serde_json::to_string(self)?);
        unsafe {
            checked(RegSetKeyValueW(
                HKEY_LOCAL_MACHINE,
                wide(KEY).as_ptr(),
                wide(VALUE).as_ptr(),
                REG_SZ,
                value.as_ptr().cast(),
                (value.len() * 2) as u32,
            ))
        }
    }
}
fn read_reg(key: &str, name: &str, flags: u32) -> Result<Option<String>> {
    let mut buf = [0u16; 4096];
    let mut len = (buf.len() * 2) as u32;
    let code = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            wide(key).as_ptr(),
            wide(name).as_ptr(),
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND | flags,
            null_mut(),
            buf.as_mut_ptr().cast(),
            &mut len,
        )
    };
    if matches!(code, ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND) {
        return Ok(None);
    }
    checked(code)?;
    Ok(Some(string(&buf)))
}
fn receipt() -> Result<Option<Receipt>> {
    read_reg(KEY, VALUE, 0)?
        .map(|s| serde_json::from_str(&s).context("Invalid USB/IP ownership record"))
        .transpose()
}
fn official_install() -> Result<Option<u32>> {
    for flags in [RRF_SUBKEY_WOW6464KEY, RRF_SUBKEY_WOW6432KEY] {
        if read_reg(OFFICIAL, "DisplayName", flags)?.is_some() {
            return Ok(Some(flags));
        }
    }
    Ok(None)
}

// Inno Setup registers this exact machine AppId. Accept its executable only,
// never a shell command or arguments supplied through the registry.
fn official_uninstaller(view: u32) -> Option<PathBuf> {
    let field = |key| read_reg(OFFICIAL, key, view).ok().flatten();
    let raw = field("UninstallString")?;
    let raw = raw.trim();
    let path = Path::new(
        raw.strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .unwrap_or(raw),
    );
    let filename = path.file_name()?.to_str()?.to_ascii_lowercase();
    let index = filename.strip_prefix("unins")?.strip_suffix(".exe")?;
    if !path.is_absolute() || index.len() != 3 || !index.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let folder =
        fs::canonicalize(field("InstallLocation").or_else(|| field("Inno Setup: App Path"))?)
            .ok()?;
    let programs = read_reg(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion",
        "ProgramFilesDir",
        view,
    )
    .ok()??;
    let root = fs::canonicalize(programs).ok()?;
    let resolved = fs::canonicalize(path).ok()?;
    if !folder.starts_with(&root)
        || resolved.parent() != Some(folder.as_path())
        || !resolved
            .file_name()?
            .eq_ignore_ascii_case(path.file_name()?)
        || !resolved.is_file()
        || !resolved.with_extension("dat").is_file()
        || !folder.join("usbip.exe").is_file()
    {
        return None;
    }
    Some(path.to_owned())
}
fn utf16_list(values: &[String]) -> Vec<u16> {
    values.iter().flat_map(|s| wide(s)).chain(Some(0)).collect()
}
impl Devices {
    fn hosts(&self, owner: Option<&Receipt>) -> Result<(Option<SP_DEVINFO_DATA>, bool)> {
        let mut owned = None;
        let mut external = false;
        for (data, ids) in self.matching_roots(HARDWARE)? {
            if owner.is_some_and(|r| contains(&ids, &r.marker())) {
                ensure!(
                    owned.is_none(),
                    "Multiple USB/IP hosts claim the same identity"
                );
                owned = Some(data);
            } else {
                external = true;
            }
        }
        Ok((owned, external))
    }
    fn register(&self, record: &Receipt) -> Result<SP_DEVINFO_DATA> {
        let mut data = info();
        let ids = utf16_list(&[HARDWARE.into(), record.marker()]);
        unsafe {
            win(SetupDiCreateDeviceInfoW(
                self.0,
                wide("USB").as_ptr(),
                &GUID_DEVCLASS_USB,
                null(),
                null_mut(),
                DICD_GENERATE_ID,
                &mut data,
            ))?;
            win(SetupDiSetDeviceRegistryPropertyW(
                self.0,
                &mut data,
                SPDRP_HARDWAREID,
                ids.as_ptr().cast(),
                (ids.len() * 2) as u32,
            ))?;
            win(SetupDiCallClassInstaller(DIF_REGISTERDEVICE, self.0, &data))?;
        }
        Ok(data)
    }
}

fn dev_id(node: u32) -> Result<String> {
    let mut id = [0u16; 512];
    cm(unsafe { CM_Get_Device_IDW(node, id.as_mut_ptr(), id.len() as u32, 0) })?;
    Ok(string(&id))
}
fn root_hub(host: u32) -> Result<Option<u32>> {
    let Some(hub) = child(host)? else {
        return Ok(None);
    };
    ensure!(
        dev_id(hub)?
            .to_ascii_uppercase()
            .starts_with(r"USB\ROOT_HUB30\"),
        "Unexpected virtual USB hub identity"
    );
    Ok(Some(hub))
}
fn started(node: u32) -> bool {
    let (mut status, mut problem) = (0, 0);
    unsafe {
        CM_Get_DevNode_Status(&mut status, &mut problem, node, 0) == CR_SUCCESS
            && status & DN_STARTED != 0
            && problem == 0
    }
}
fn wait_hub(host: u32) -> Result<u32> {
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        if let Some(hub) = root_hub(host)? {
            if started(hub) {
                return Ok(hub);
            }
        }
        ensure!(
            Instant::now() < deadline,
            "虚拟 USB 集线器未就绪。请重启 Windows 后，在「虚拟输出驱动 → 驱动详情」中修复 usbip-win2。"
        );
        sleep(Duration::from_millis(100));
    }
}

pub struct Inventory {
    pub managed: bool,
    pub external: bool,
    pub registered: bool,
    pub uninstaller: Option<PathBuf>,
    pub complete: bool,
    pub removing: bool,
}
pub fn inventory() -> Result<Inventory> {
    let owner = receipt()?;
    let official = official_install()?;
    let registered = official.is_some();
    let (host, other) = Devices::roots()?.hosts(owner.as_ref())?;
    let external = other || registered;
    let managed = owner.is_some() && !external;
    let complete = host.is_some_and(|h| {
        started(h.DevInst)
            && root_hub(h.DevInst)
                .ok()
                .flatten()
                .is_some_and(|hub| started(hub) && filter::active(hub).unwrap_or(false))
    });
    Ok(Inventory {
        managed,
        external,
        registered,
        uninstaller: official.and_then(official_uninstaller),
        complete,
        removing: managed && owner.is_some_and(|r| r.removing),
    })
}

fn publish(path: &Path) -> Result<Option<String>> {
    let source: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut dest = [0u16; 1024];
    let ok = unsafe {
        SetupCopyOEMInfW(
            source.as_ptr(),
            null(),
            SPOST_PATH,
            SP_COPY_NOOVERWRITE,
            dest.as_mut_ptr(),
            dest.len() as u32,
            null_mut(),
            null_mut(),
        )
    };
    if ok == 0 && unsafe { GetLastError() } == ERROR_FILE_EXISTS {
        return Ok(None);
    }
    win(ok).context("Windows 无法暂存签名的 USB/IP 驱动包")?;
    let full = string(&dest);
    let name = Path::new(&full)
        .file_name()
        .context("Missing OEM driver name")?
        .to_string_lossy()
        .to_ascii_lowercase();
    ensure!(oem_name(&name), "Invalid OEM driver name");
    Ok(Some(name))
}

pub(super) fn install(repair: bool) -> Result<u32> {
    let devices = Devices::roots()?;
    let previous = receipt()?;
    let (existing, other) = devices.hosts(previous.as_ref())?;
    if !repair && vhci::is_available() {
        return Ok(0);
    }
    ensure!(
        !other && official_install()?.is_none(),
        "已有其他软件管理的 USB/IP 驱动，请通过原安装程序修复。"
    );
    ensure!(
        repair == previous.is_some(),
        "USB/IP 安装状态已改变，请重新检测。"
    );
    let dir = StagingDir::create()?;
    let inf = stage(&dir, INF)?;
    stage(&dir, "usbip2_ude.cat")?;
    stage(&dir, "usbip2_ude.sys")?;
    let filter = stage(&dir, "usbip2_filter.sys")?;
    let mut record = previous.unwrap_or(Receipt {
        token: uuid::Uuid::new_v4(),
        package: None,
        removing: false,
    });
    // Journal first. An interrupted install can be resumed without creating a
    // second root device, even if the first host never started.
    record.removing = false;
    record.save()?;
    if let Some(package) = publish(&inf)? {
        record.package = Some(package);
        record.save()?;
    }
    let new_host = existing.is_none();
    let host = match existing {
        Some(h) => h,
        None => devices.register(&record)?,
    };
    if new_host || !started(host.DevInst) {
        let mut reboot = 0;
        // Limit the bind to this device. Never force a driver update by HWID.
        if let Err(e) =
            win(unsafe { DiInstallDevice(null_mut(), devices.0, &host, null(), 0, &mut reboot) })
        {
            if new_host {
                unsafe {
                    SetupDiCallClassInstaller(DIF_REMOVE, devices.0, &host);
                }
            }
            return Err(e).context("无法启动虚拟 USB 主控制器");
        }
        if reboot != 0 {
            return Ok(3010);
        }
    }
    let hub = wait_hub(host.DevInst)?;
    if filter::attach(host.DevInst, hub, &filter)? {
        return Ok(3010);
    }
    ensure!(
        vhci::is_available(),
        "未检测到 USB/IP 接口，请重启后重新检测。"
    );
    Ok(0)
}

pub fn require_idle() -> Result<()> {
    if vhci::is_available() {
        ensure!(
            vhci::imported()
                .map_err(|e| anyhow::anyhow!("{e:?}"))?
                .is_empty(),
            "USB/IP 正在使用，请先断开其他虚拟 USB 设备。"
        );
    }
    Ok(())
}

pub(super) fn remove() -> Result<u32> {
    let mut record = receipt()?.context("此 USB/IP 驱动不由 Motion Studio 管理")?;
    let devices = Devices::roots()?;
    let (host, other) = devices.hosts(Some(&record))?;
    ensure!(
        !other && official_install()?.is_none(),
        "USB/IP 已由其他软件共同管理，请在 Windows 中检查。"
    );
    let mut reboot = 0;
    if let Some(host) = host {
        require_idle()?;
        if let Some(hub) = root_hub(host.DevInst)? {
            ensure!(
                child(hub)?.is_none(),
                "虚拟 USB 集线器仍有设备，请先断开再卸载。"
            );
        }
        win(unsafe { DiUninstallDevice(null_mut(), devices.0, &host, 0, &mut reboot) })?;
    }
    record.removing = true;
    record.save()?;
    drop(devices);
    let (still_here, other) = Devices::roots()?.hosts(Some(&record))?;
    if still_here.is_some() {
        return Ok(3010);
    }
    ensure!(
        !other && official_install()?.is_none(),
        "USB/IP ownership changed during removal"
    );
    let restart = filter::remove()?;
    if let Some(name) = &record.package {
        let file = oem_inf_path(name)?;
        if file.try_exists()? && matches_payload(&payload(INF)?, &fs::read(file)?) {
            // Without SUOI_FORCEDELETE, Windows rejects removal of an in-use package.
            win(unsafe { SetupUninstallOEMInfW(wide(name).as_ptr(), 0, null()) })?;
        }
    }
    checked(unsafe {
        RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, wide(KEY).as_ptr(), wide(VALUE).as_ptr())
    })?;
    Ok(if restart || reboot != 0 { 3010 } else { 0 })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ownership_requires_exact_marker_and_published_inf_names() {
        let record = Receipt {
            token: uuid::Uuid::nil(),
            package: None,
            removing: false,
        };
        let ids = multi(&utf16_list(&[HARDWARE.into(), record.marker()]));
        assert!(contains(&ids, HARDWARE) && contains(&ids, &record.marker()));
        assert!(!contains(&[HARDWARE.into()], &record.marker()));
        assert!(oem_name("oem114.inf"));
        for invalid in ["oem.inf", "../oem1.inf", "oem23.inf.bak", "usbip2_ude.inf"] {
            assert!(!oem_name(invalid));
        }
    }
}
