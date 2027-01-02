use motion_core::storage::Language;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry,
};

pub struct TrayMenu {
    open: MenuItem<Wry>,
    restart: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

pub fn confirm_exit(window: &tauri::Window, language: Language) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO,
    };
    let message = if language == Language::En {
        windows_sys::core::w!("Changes may be lost or an operation interrupted. Exit Motion Studio?")
    } else {
        windows_sys::core::w!("退出可能丢失未保存的修改或中断当前操作。确定退出 Motion Studio 吗？")
    };
    let Ok(owner) = window.hwnd() else { return false };
    unsafe {
        MessageBoxW(
            owner.0.cast(), message, windows_sys::core::w!("Motion Studio"),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
        ) == IDYES
    }
}

fn labels(language: Language) -> (&'static str, &'static str, &'static str) {
    if language == Language::En {
        ("Open Motion Studio", "Restart Motion Studio", "Exit Motion Studio")
    } else {
        ("打开 Motion Studio", "重启软件", "退出 Motion Studio")
    }
}

pub fn update_language(app: &AppHandle, language: Language) {
    if let Some(menu) = app.try_state::<TrayMenu>() {
        let (open, restart, quit) = labels(language);
        let _ = menu.open.set_text(open);
        let _ = menu.restart.set_text(restart);
        let _ = menu.quit.set_text(quit);
    }
}

#[derive(serde::Deserialize)]
pub struct ProfileItem {
    id: String,
    name: String,
    game: Option<String>,
}

#[derive(serde::Deserialize)]
pub struct MenuState {
    language: Language,
    action: String,
    enabled: bool,
    switchable: bool,
    current: Option<String>,
    profiles: Vec<ProfileItem>,
}

fn caption(name: &str) -> String {
    name.replace('&', "&&").replace(['\r', '\n', '\t'], " ")
}

#[tauri::command]
pub fn sync_tray(
    app: AppHandle,
    window: tauri::WebviewWindow,
    model: MenuState,
) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    let Some(items) = app.try_state::<TrayMenu>() else {
        return Ok(());
    };
    let Some(icon) = app.tray_by_id("studio") else {
        return Ok(());
    };
    let en = model.language == Language::En;
    let label = match (model.action.as_str(), en) {
        ("start", false) => "启动映射",
        ("start", true) => "Start mapping",
        ("waiting", false) => "取消等待",
        ("waiting", true) => "Cancel waiting",
        ("preparing", false) => "取消启动",
        ("preparing", true) => "Cancel startup",
        (_, false) => "停止映射",
        (_, true) => "Stop mapping",
    };
    let action = MenuItem::with_id(
        &app,
        if model.action == "start" {
            "studio-start"
        } else {
            "studio-stop"
        },
        label,
        model.enabled,
        None::<&str>,
    )
    .map_err(crate::text)?;
    let profiles = Submenu::new(
        &app,
        if en {
            "Quick switch"
        } else {
            "快速切换配置"
        },
        model.switchable && !model.profiles.is_empty(),
    )
    .map_err(crate::text)?;
    let mut groups = std::collections::HashMap::new();
    for entry in model.profiles {
        let parent = if let Some(game) = entry.game {
            if !groups.contains_key(&game) {
                let group = Submenu::new(&app, caption(&game), true).map_err(crate::text)?;
                profiles.append(&group).map_err(crate::text)?;
                groups.insert(game.clone(), group);
            }
            &groups[&game]
        } else {
            &profiles
        };
        let selected = model.current.as_ref() == Some(&entry.id);
        let name = format!(
            "{}{}",
            if selected { "✓  " } else { "     " },
            caption(&entry.name)
        );
        let item = MenuItem::with_id(
            &app,
            format!("studio-profile:{}", entry.id),
            name,
            true,
            None::<&str>,
        )
        .map_err(crate::text)?;
        parent.append(&item).map_err(crate::text)?;
    }
    let sep = PredefinedMenuItem::separator(&app).map_err(crate::text)?;
    let end = PredefinedMenuItem::separator(&app).map_err(crate::text)?;
    let menu = Menu::with_items(
        &app,
        &[&items.open, &sep, &action, &profiles, &end, &items.restart, &items.quit],
    )
    .map_err(crate::text)?;
    icon.set_menu(Some(menu)).map_err(crate::text)
}

#[tauri::command]
pub fn restore_main(app: AppHandle) {
    restore(&app);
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
    let (open_label, restart_label, quit_label) = labels(language);
    let open = MenuItem::with_id(app, "studio-open", open_label, true, None::<&str>)?;
    let restart = MenuItem::with_id(app, "studio-restart", restart_label, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "studio-quit", quit_label, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &separator, &restart, &quit])?;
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
            "studio-restart" => {
                crate::release_instance_mutex();
                app.restart();
            }
            "studio-quit" => app.exit(0),
            id if matches!(id, "studio-start" | "studio-stop")
                || id.starts_with("studio-profile:") =>
            {
                if app.emit_to("main", "studio-tray", id).is_err() {
                    restore(app);
                }
            }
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
    app.manage(TrayMenu { open, restart, quit });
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
