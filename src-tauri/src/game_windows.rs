//! Read only the foreground application's executable. Enumerate other windows
//! only for the explicit picker in the main window.
use motion_core::game_detection::is_launcher;
use std::{
    collections::HashSet,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use tauri::WebviewWindow;
use tauri_plugin_dialog::DialogExt;
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, WAIT_OBJECT_0},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    },
    UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindowLongW, GetWindowThreadProcessId,
        IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    },
};

#[derive(Debug)]
pub(crate) struct Process {
    pub pid: u32,
    pub path: String,
    handle: OwnedHandle,
}

impl Process {
    fn open(pid: u32) -> Option<Self> {
        let raw = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            )
        };
        if raw.is_null() {
            return None;
        }
        // OpenProcess returned an owned handle. Keep this instance even if
        // the window changes or Windows subsequently reuses the PID.
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        let mut buffer = vec![0u16; 32_768];
        let mut size = buffer.len() as u32;
        // Flags 0 asks for a Win32 path, matching the file picker.
        if unsafe { QueryFullProcessImageNameW(raw, 0, buffer.as_mut_ptr(), &mut size) } == 0 {
            return None;
        }
        let path = String::from_utf16(&buffer[..size as usize]).ok()?;
        Some(Self { pid, path, handle })
    }

    pub(crate) fn alive(&self) -> bool {
        // Only a signaled process handle positively identifies an exit.
        unsafe { WaitForSingleObject(self.handle.as_raw_handle(), 0) != WAIT_OBJECT_0 }
    }
}

pub(crate) fn window_pid(window: HWND) -> Option<u32> {
    let mut pid = 0;
    if !window.is_null() {
        unsafe { GetWindowThreadProcessId(window, &mut pid) };
    }
    (pid != 0).then_some(pid)
}

/// A transiently missing or inaccessible foreground window is unknown.
pub(crate) fn foreground() -> Option<Process> {
    let window = unsafe { GetForegroundWindow() };
    let process = Process::open(window_pid(window)?)?;
    (window_pid(unsafe { GetForegroundWindow() }) == Some(process.pid) && process.alive())
        .then_some(process)
}

unsafe extern "system" fn collect_window(window: HWND, data: LPARAM) -> i32 {
    if IsWindowVisible(window) != 0
        && GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW == 0
    {
        if let Some(pid) = window_pid(window).filter(|&pid| pid != std::process::id()) {
            // EnumWindows calls synchronously with the Vec passed by list_game_windows.
            let processes = &mut *(data as *mut Vec<u32>);
            if !processes.contains(&pid) {
                processes.push(pid);
            }
        }
    }
    1
}

fn picker_paths(paths: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    paths
        .filter(|path| {
            let key = path.to_lowercase();
            key.ends_with(".exe") && !is_launcher(&key) && seen.insert(key)
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn list_game_windows(window: WebviewWindow) -> Result<Vec<String>, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    crate::background(|| {
        let mut processes = Vec::<u32>::new();
        if unsafe {
            EnumWindows(
                Some(collect_window),
                (&mut processes as *mut Vec<u32>) as LPARAM,
            )
        } == 0
        {
            return Err(crate::text(std::io::Error::last_os_error()));
        }
        Ok(picker_paths(
            processes
                .into_iter()
                .filter_map(Process::open)
                .map(|p| p.path),
        ))
    })
    .await
}

#[tauri::command]
pub(crate) async fn choose_game_executable(
    window: WebviewWindow,
) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("Main window required".into());
    }
    crate::background(move || {
        let Some(file) = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("*.exe", &["exe"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(crate::text)?;
        path.to_str()
            .map(|s| Some(s.to_owned()))
            .ok_or_else(|| "Invalid executable path".into())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picker_skips_launchers_and_duplicates_but_keeps_distinct_installs() {
        let paths = [
            r"C:\Games\Game.exe",
            r"C:\Apps\Steam.EXE",
            r"c:\games\GAME.EXE",
            r"C:\Games\misc.bin",
            r"D:\Games\Game.exe",
        ];
        assert_eq!(
            picker_paths(paths.into_iter().map(String::from)),
            [paths[0], paths[4]]
        );
    }
}
