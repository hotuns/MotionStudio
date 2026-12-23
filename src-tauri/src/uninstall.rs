//! NSIS-only, before Tauri startup: no WebView, engine session or device creation.
use crate::component_removal::{Component, Removal};
use crate::installers;
use motion_core::hidmaestro::maintenance::{self, Job};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS},
    System::Threading::CreateMutexW,
};

fn plan(kind: Component) -> Option<Removal> {
    match kind.inspect().1? {
        Removal::Usbip => Some(Removal::Usbip),
        Removal::HidMaestro if maintenance::owns_hidmaestro() => Some(Removal::HidMaestro),
        Removal::Msi(id) if kind == Component::HidHide => {
            let journal = std::path::PathBuf::from(std::env::var_os("APPDATA")?)
                .join("io.hotuns.motionstudio")
                .join(motion_core::visibility::SESSION_JOURNAL);
            (!journal.try_exists().ok()?).then_some(Removal::Msi(id))
        }
        _ => None,
    }
}

fn run(action: &str) -> Result<i32, String> {
    let layout = crate::distribution::detect().map_err(crate::text)?;
    if layout.portable
        || layout.development
        || layout.data.is_some()
        || std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_some()
    {
        return Ok(1);
    }
    // Keep other Studio sessions (including portable) out until this process exits.
    let name: Vec<u16> = "Local\\MotionStudioUI"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    unsafe {
        let mutex = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if mutex.is_null() || GetLastError() == ERROR_ALREADY_EXISTS {
            return Ok(2);
        }
    }
    let kind = match action {
        "inspect" => {
            let mut mask = 64;
            for (kind, bit) in [
                (Component::Usbip, 1),
                (Component::HidMaestro, 2),
                (Component::HidHide, 4),
            ] {
                if plan(kind).is_some() {
                    mask |= bit;
                }
            }
            return Ok(mask);
        }
        "usbip" => Component::Usbip,
        "hidmaestro" => Component::HidMaestro,
        "hidhide" => Component::HidHide,
        _ => return Ok(1),
    };
    let engine = layout.root().join("resources/motion-engine.exe");
    let result = match plan(kind) {
        Some(Removal::Usbip) => installers::maintain_at(&engine, &[Job::RemoveUsbip], |_| {})?,
        Some(Removal::HidMaestro) => {
            installers::maintain_at(&engine, &[Job::RemoveOwnedHidmaestro], |_| {})?
        }
        Some(Removal::Msi(id)) => installers::msi_product(id, false)?,
        _ => return Ok(1),
    };
    Ok(if result.cancelled {
        1223
    } else if result.reboot_required {
        3010
    } else {
        0
    })
}

pub fn dispatch() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != "--uninstall-component" {
        return None;
    }
    Some(match (args.next(), args.next()) {
        (Some(action), None) => run(&action.to_string_lossy()).unwrap_or(1),
        _ => 1,
    })
}
