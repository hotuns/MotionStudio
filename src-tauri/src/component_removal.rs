use crate::{
    components::{self, DriverInfo},
    installers,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::AppHandle;
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Component {
    HidHide,
    Vigem,
    HidMaestro,
    Usbip,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RemovalMethod {
    Direct,
    Uninstaller,
    Driver,
    Windows,
}

pub(super) enum Removal {
    Msi(Uuid),
    HidMaestro,
    Usbip,
    UsbipUninstaller(PathBuf),
    VigemDriver(Vec<String>),
    Windows,
}

impl Removal {
    pub fn method(&self) -> RemovalMethod {
        match self {
            Self::Windows => RemovalMethod::Windows,
            Self::UsbipUninstaller(_) => RemovalMethod::Uninstaller,
            Self::VigemDriver(_) => RemovalMethod::Driver,
            Self::Msi(_) | Self::HidMaestro | Self::Usbip => RemovalMethod::Direct,
        }
    }
}

impl Component {
    pub(super) fn inspect(self) -> (DriverInfo, Option<Removal>) {
        let key = match self {
            Self::HidHide => "hidhide",
            Self::HidMaestro => "hidmaestro",
            Self::Usbip => "usbip",
            Self::Vigem => "vigem",
        };
        if motion_core::hidmaestro::maintenance::pending_restart(key) {
            return (
                DriverInfo {
                    status: "restart_required".into(),
                    error: None,
                },
                None,
            );
        }
        match self {
            Self::HidMaestro => {
                let (status, error) = motion_core::hidmaestro::driver_status();
                let removal = matches!(status.as_str(), "running" | "partial" | "incompatible")
                    .then_some(Removal::HidMaestro);
                (DriverInfo { status, error }, removal)
            }
            Self::Usbip => {
                let service = components::driver("usbip2_ude");
                if matches!(service.status.as_str(), "restart_required" | "unsupported") {
                    return (service, None);
                }
                let filter = components::driver("usbip2_filter");
                if filter.status == "restart_required" {
                    return (filter, None);
                }
                let available = motion_core::dualsense::host_controller_available();
                let state = match motion_core::hidmaestro::maintenance::usbip_inventory() {
                    Ok(state) => state,
                    Err(error) => {
                        return (
                            DriverInfo {
                                status: if available { "running" } else { "unknown" }.into(),
                                error: Some(format!(
                                    "无法确认 USB/IP 组件来源，已禁用维护操作。{error:#}"
                                )),
                            },
                            None,
                        )
                    }
                };
                let (status, error) = if state.removing {
                    (
                        "partial",
                        Some("usbip-win2 卸载尚未完成。点击「卸载」继续清理，或点击「修复」恢复使用。".into()),
                    )
                } else if state.managed && (!state.complete || !available) {
                    (
                        "partial",
                        Some("虚拟主控制器或音频驱动未就绪，请在「虚拟输出驱动 → 驱动详情」中修复 usbip-win2。".into()),
                    )
                } else if available {
                    ("running", None)
                } else if state.external || service.status == "running" {
                    ("unavailable", Some("已有 USB/IP 组件未就绪，请通过原安装程序修复，或重启 Windows 后重新检测。".into()))
                } else if service.status == "unknown" {
                    return (service, None);
                } else {
                    ("missing", None)
                };
                let removal = if state.managed {
                    Some(Removal::Usbip)
                } else if let Some(exe) = state.uninstaller {
                    Some(Removal::UsbipUninstaller(exe))
                } else if state.registered {
                    Some(Removal::Windows)
                } else {
                    None
                };
                (
                    DriverInfo {
                        status: status.into(),
                        error,
                    },
                    removal,
                )
            }
            Self::HidHide | Self::Vigem => {
                let mut info = components::driver(if self == Self::HidHide {
                    "HidHide"
                } else {
                    "ViGEmBus"
                });
                if info.status == "restart_required" {
                    return (info, None);
                }
                let removal = match registered_products(self) {
                    Ok(products) if !products.is_empty() => {
                        if info.status == "missing" {
                            info.status = "partial".into();
                            info.error = Some(if self == Self::HidHide && products.len() == 1 {
                                "Windows 仍登记了 HidHide，但驱动服务缺失。可点击修复。"
                            } else {
                                "Windows 仍登记了安装包，但驱动服务缺失。可在确认不再需要后卸载。"
                            }.into());
                        }
                        // If multiple versions coexist, let the user choose one in Windows.
                        match products.as_slice() {
                            [id] => Some(Removal::Msi(*id)),
                            _ => Some(Removal::Windows),
                        }
                    }
                    Ok(_) if self == Self::Vigem => return standalone_vigem(info),
                    Err(error) if self == Self::Vigem => {
                        info.error = Some(error);
                        None
                    }
                    Err(error) if info.status == "missing" => {
                        info.status = "unknown".into();
                        info.error = Some(error);
                        Some(Removal::Windows)
                    }
                    _ if matches!(info.status.as_str(), "missing" | "unsupported") => None,
                    _ => Some(Removal::Windows),
                };
                (info, removal)
            }
        }
    }
}

// A driver installed by another mapping program may have no Windows
// Installer product and no entry in Installed apps.
fn standalone_vigem(mut info: DriverInfo) -> (DriverInfo, Option<Removal>) {
    match motion_core::hidmaestro::maintenance::vigem_packages() {
        Ok(packages) if !packages.is_empty() => {
            if matches!(info.status.as_str(), "missing" | "unknown") {
                info.status = "partial".into();
            }
            (info, Some(Removal::VigemDriver(packages)))
        }
        Ok(_) => {
            if matches!(info.status.as_str(), "running" | "stopped") {
                info.error = Some("检测到 ViGEmBus 服务，但无法定位驱动包。请重启 Windows 后重新检测。".into());
            }
            (info, None)
        }
        Err(error) => {
            info.error = Some(format!("无法确认 ViGEmBus 驱动包。{error:#}"));
            (info, None)
        }
    }
}

// Both Nefarius setup projects declare their original and current MSI upgrade families.
// Only use the machine product's own installed name. Never execute an ARP UninstallString.
#[cfg(windows)]
fn registered_products(component: Component) -> Result<Vec<Uuid>, String> {
    use windows_sys::Win32::{
        Foundation::{
            ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS, ERROR_UNKNOWN_PRODUCT,
            ERROR_UNKNOWN_PROPERTY,
        },
        System::ApplicationInstallationAndServicing::{
            MsiEnumRelatedProductsW, MsiGetProductInfoExW, INSTALLPROPERTY_INSTALLEDPRODUCTNAME,
            MSIINSTALLCONTEXT_MACHINE,
        },
    };
    let (families, names): (&[&str], &[&str]) = match component {
        Component::HidHide => (
            &[
                "{8822CC70-E2A5-4CB7-8F14-E27101150A1D}",
                "{88FDE3F4-0C3A-4462-9FE0-5C25648A1026}",
            ],
            &["HidHide", "HidHide Drivers", "Nefarius HidHide"],
        ),
        Component::Vigem => (
            &[
                "{67175F6C-AA18-43A7-AE60-2FC3FD10BF79}",
                "{0A4A02DE-0BE3-4BF4-91F0-1EA47AD26881}",
            ],
            &[
                "ViGEm Bus Driver",
                "Virtual Gamepad Emulation Bus Driver",
                "Nefarius Virtual Gamepad Emulation Bus Driver",
            ],
        ),
        _ => return Err("Unknown MSI component".into()),
    };
    let mut products = Vec::new();
    for family in families {
        let family: Vec<u16> = family.encode_utf16().chain(Some(0)).collect();
        for index in 0.. {
            let mut code = [0u16; 39];
            match unsafe { MsiEnumRelatedProductsW(family.as_ptr(), 0, index, code.as_mut_ptr()) } {
                ERROR_NO_MORE_ITEMS => break,
                ERROR_SUCCESS => {}
                error => return Err(std::io::Error::from_raw_os_error(error as i32).to_string()),
            }
            let mut name = [0u16; 128];
            let mut len = name.len() as u32;
            match unsafe {
                MsiGetProductInfoExW(
                    code.as_ptr(),
                    std::ptr::null(),
                    MSIINSTALLCONTEXT_MACHINE,
                    INSTALLPROPERTY_INSTALLEDPRODUCTNAME,
                    name.as_mut_ptr(),
                    &mut len,
                )
            } {
                ERROR_SUCCESS => {}
                ERROR_UNKNOWN_PRODUCT | ERROR_UNKNOWN_PROPERTY | ERROR_MORE_DATA => continue,
                error => return Err(std::io::Error::from_raw_os_error(error as i32).to_string()),
            }
            let name = String::from_utf16_lossy(&name[..len as usize]);
            if names
                .iter()
                .any(|expected| name.eq_ignore_ascii_case(expected))
            {
                let id = Uuid::parse_str(&String::from_utf16_lossy(&code[..38]))
                    .map_err(|e| e.to_string())?;
                if !products.contains(&id) {
                    products.push(id);
                }
            }
        }
    }
    Ok(products)
}

#[cfg(not(windows))]
fn registered_products(_: Component) -> Result<Vec<Uuid>, String> {
    Ok(Vec::new())
}

pub(super) fn uninstall(
    app: &AppHandle,
    state: &crate::AppState,
    kind: Component,
    method: RemovalMethod,
) -> Result<installers::InstallResult, String> {
    let _gate = components::GATE
        .lock()
        .map_err(|_| "Component control lock failed")?;
    let (_, plan) = kind.inspect();
    let plan = plan
        .filter(|plan| plan.method() == method)
        .ok_or("组件的安装状态已变化，请重新检测后再卸载。")?;
    if kind == Component::HidHide {
        let visibility = state
            .client
            .snapshot
            .lock()
            .map_err(crate::text)?
            .status
            .visibility
            .clone();
        if visibility.requested {
            return Err("请先停止映射或观察，再卸载组件。".into());
        }
        let journal = state
            .store
            .root
            .join(motion_core::visibility::SESSION_JOURNAL);
        if visibility.active || journal.try_exists().map_err(crate::text)? {
            state
                .client
                .request(motion_core::protocol::Command::RecoverVisibility)
                .map_err(|error| {
                    format!("卸载前恢复手柄可见性失败。请在「手动管理隐藏规则」中重试。{error}")
                })?;
        }
    }
    match plan {
        Removal::Msi(id) => installers::msi_product(id,false),
        Removal::UsbipUninstaller(path) => {
            motion_core::hidmaestro::maintenance::require_usbip_idle().map_err(crate::text)?;
            installers::usbip_uninstaller(&path)
        }
        Removal::HidMaestro | Removal::Usbip | Removal::VigemDriver(_) => {
            use motion_core::hidmaestro::maintenance::Job;
            let job = match kind {
                Component::Usbip => Job::RemoveUsbip,
                Component::Vigem => Job::RemoveVigemDriver,
                Component::HidMaestro => Job::RemoveHidmaestro,
                Component::HidHide => unreachable!(),
            };
            installers::maintain(app, &[job], |_| {})
        }
        Removal::Windows => {
            open::that("ms-settings:appsfeatures").map_err(|e| e.to_string())?;
            installers::result(0)
        }
    }
}
