use motion_core::storage::Language;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Wry,
};

pub struct TrayMenu {
    open: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

fn labels(language: Language) -> (&'static str, &'static str) {
    if language == Language::En {
        ("Open Motion Studio", "Exit Motion Studio")
    } else {
        ("打开 Motion Studio", "退出 Motion Studio")
    }
}

pub fn update_language(app: &AppHandle, language: Language) {
    if let Some(menu) = app.try_state::<TrayMenu>() {
        let (open, quit) = labels(language);
        let _ = menu.open.set_text(open);
        let _ = menu.quit.set_text(quit);
    }
}

fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.set_focus();
    }
}

pub fn install(app: &AppHandle, language: Language) -> anyhow::Result<()> {
    let (open_label, quit_label) = labels(language);
    let open = MenuItem::with_id(app, "studio-open", open_label, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "studio-quit", quit_label, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &separator, &quit])?;
    let icon = app
        .default_window_icon()
        .ok_or_else(|| anyhow::anyhow!("Missing tray icon"))?;
    TrayIconBuilder::with_id("studio")
        .icon(icon.clone())
        .tooltip("Motion Studio")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "studio-open" => restore(app),
            "studio-quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore(tray.app_handle());
            }
        })
        .build(app)?;
    app.manage(TrayMenu { open, quit });
    Ok(())
}

// A second launch signals the existing process even when its window is hidden.
// This event carries no input or command payload.
fn event_name() -> Vec<u16> {
    "Local\\MotionStudioShowMain"
        .encode_utf16()
        .chain(Some(0))
        .collect()
}

pub fn notify_running_instance() {
    use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::*};
    unsafe {
        let event = OpenEventW(EVENT_MODIFY_STATE, 0, event_name().as_ptr());
        if !event.is_null() {
            SetEvent(event);
            CloseHandle(event);
        }
    }
}

pub fn listen_for_launch(app: AppHandle) -> std::io::Result<()> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{Foundation::WAIT_OBJECT_0, System::Threading::*};
    let raw = unsafe { CreateEventW(std::ptr::null(), 0, 0, event_name().as_ptr()) };
    if raw.is_null() {
        return Err(std::io::Error::last_os_error());
    }
    let event = unsafe { OwnedHandle::from_raw_handle(raw) };
    std::thread::Builder::new()
        .name("studio-reopen".into())
        .spawn(move || {
            while unsafe { WaitForSingleObject(event.as_raw_handle(), INFINITE) } == WAIT_OBJECT_0 {
                restore(&app);
            }
        })?;
    Ok(())
}
