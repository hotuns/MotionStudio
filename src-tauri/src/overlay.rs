//! Ordinary desktop notification surface. No game hooks or focus activation.
use motion_core::storage::{OverlayPosition, Settings};
use std::sync::{Arc, Condvar, Mutex};

#[derive(Clone, Debug)]
struct Notice {
    name: String,
    duration: std::time::Duration,
    position: OverlayPosition,
    monitor: Option<String>,
    fault: bool,
}
fn label(value: &str) -> String {
    value.chars().filter(|c| !c.is_control()).take(80).collect()
}
#[derive(Default)]
struct Slot {
    pending: Option<Notice>,
    showing_start: bool,
    dismiss: bool,
    shutdown: bool,
    error: Option<String>,
}
type Shared = (Mutex<Slot>, Condvar);
#[derive(Clone)]
pub struct Overlay(Arc<Shared>);
impl Overlay {
    pub fn start() -> Self {
        let overlay = Self(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let slot = overlay.0.clone();
        std::thread::spawn(move || {
            if let Err(error) = native::run(slot.clone()) {
                if let Ok(mut state) = slot.0.lock() {
                    state.error = Some(error);
                }
            }
        });
        overlay
    }
    pub fn show(&self, settings: &Settings, name: &str) -> Result<(), String> {
        self.show_notice(settings, name, false, false)
    }
    pub fn show_start(&self, settings: &Settings, profile: Option<&str>) -> Result<(), String> {
        if !settings.notifications.mapping { return Ok(()); }
        let title = if settings.language == motion_core::storage::Language::En {
            "Mapping started"
        } else {
            "映射已开启"
        };
        let text = match profile.map(str::trim).filter(|s| !s.is_empty()) {
            Some(name) => format!("{title} · {name}"),
            None => title.to_owned(),
        };
        self.show_notice(settings, &text, false, true)
    }
    pub fn show_stop(&self, settings: &Settings) -> Result<(), String> {
        if !settings.notifications.mapping { return Ok(()); }
        let title = if settings.language == motion_core::storage::Language::En {
            "Mapping stopped"
        } else {
            "映射已关闭"
        };
        self.show_notice(settings, title, false, false)
    }
    pub fn show_fault(&self, settings: &Settings) -> Result<(), String> {
        if !settings.notifications.fault { return Ok(()); }
        let text = if settings.language == motion_core::storage::Language::En {
            "Mapping error · Check Motion Studio"
        } else {
            "映射异常 · 请查看 Motion Studio"
        };
        self.show_notice(settings, text, true, false)
    }
    fn show_notice(&self, settings: &Settings, name: &str, fault: bool, start: bool) -> Result<(), String> {
        if !settings.overlay_enabled {
            return Ok(());
        }
        let mut slot = self.0 .0.lock().map_err(|_| "配置提示暂不可用")?;
        if let Some(error) = &slot.error {
            return Err(error.clone());
        }
        if slot.shutdown {
            return Err("应用正在退出".into());
        }
        // A fast switch replaces the old notice and its deadline; never queue
        // stale profile names behind the configuration that is actually active.
        slot.dismiss = false;
        slot.showing_start = start;
        slot.pending = Some(Notice {
            position: settings.overlay_position,
            monitor: settings.notifications.monitor.clone(),
            name: label(name),
            fault,
            duration: std::time::Duration::from_millis(u64::from(
                settings.overlay_duration_ms.clamp(1000, 8000),
            )),
        });
        self.0 .1.notify_one();
        Ok(())
    }
    pub fn dismiss_start(&self) {
        self.dismiss_if(true);
    }
    pub fn dismiss(&self) {
        self.dismiss_if(false);
    }
    fn dismiss_if(&self, start_only: bool) {
        if let Ok(mut slot) = self.0 .0.lock() {
            if start_only && !slot.showing_start { return; }
            slot.showing_start = false;
            slot.pending = None;
            slot.dismiss = true;
            self.0 .1.notify_one();
        }
    }
    pub fn shutdown(&self) {
        if let Ok(mut slot) = self.0 .0.lock() {
            slot.pending = None;
            slot.shutdown = true;
            self.0 .1.notify_one();
        }
    }
}
fn position(work: [i32; 4], size: [i32; 2], margin: i32, corner: OverlayPosition) -> [i32; 2] {
    use OverlayPosition::*;
    let axis = |lo: i32, hi: i32, length: i32, start: bool| {
        let end = (hi - length).max(lo);
        if start { (lo + margin).min(end) } else { (end - margin).max(lo) }
    };
    [
        axis(work[0], work[2], size[0], matches!(corner, TopLeft | BottomLeft)),
        axis(work[1], work[3], size[1], matches!(corner, TopLeft | TopRight)),
    ]
}

#[cfg(windows)]
pub(crate) mod native {
    use super::*;
    use std::{
        mem::zeroed,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::{HiDpi::*, WindowsAndMessaging::*},
    };
    pub(crate) unsafe fn target_monitor(name: Option<&str>) -> HMONITOR {
        struct Lookup<'a> { name: &'a str, found: HMONITOR }
        unsafe extern "system" fn visit(monitor: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> i32 {
            let lookup = &mut *(data as *mut Lookup<'_>);
            let mut info: MONITORINFOEXW = zeroed();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(monitor, &mut info.monitorInfo) != 0 {
                let n = info.szDevice.iter().position(|c| *c == 0).unwrap_or(info.szDevice.len());
                if String::from_utf16_lossy(&info.szDevice[..n]) == lookup.name {
                    lookup.found = monitor;
                    return 0;
                }
            }
            1
        }
        if let Some(name) = name {
            let mut lookup = Lookup { name, found: std::ptr::null_mut() };
            EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(visit), (&mut lookup as *mut Lookup<'_>) as LPARAM);
            if !lookup.found.is_null() { return lookup.found; }
        }
        MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTONEAREST)
    }

    pub(crate) const EX_STYLE: u32 =
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT;
    const COLOR_BG: u32 = 0x00231d18;
    const COLOR_FAULT: u32 = 0x002b265f;
    const NAME_PADDING: i32 = 12;
    // Offset in logical pixels and layered window opacity. The transition
    // fits inside the configured timeout, including rapid replacements.
    fn notice_frame(elapsed: u128, remaining: u128, animate: bool) -> (i32, u8) {
        if !animate {
            return (0, 245);
        }
        let enter = (1.0 - elapsed.min(190) as f64 / 190.0).powi(3);
        let exit = (1.0 - remaining.min(170) as f64 / 170.0).powi(2);
        let hidden = enter.max(exit);
        ((14.0 * hidden).round() as i32, (245.0 * (1.0 - hidden)).round() as u8)
    }

    #[test]
    fn notice_motion_stays_inside_timeout() {
        assert_eq!(notice_frame(0, 1000, true), (14, 0));
        assert_eq!(notice_frame(190, 810, true), (0, 245));
        assert_eq!(notice_frame(830, 170, true), (0, 245));
        assert_eq!(notice_frame(1000, 0, true), (14, 0));
        assert_eq!(notice_frame(0, 1000, false), (0, 245));
        assert_eq!(notice_frame(999, 1, false), (0, 245));
        for t in 1..=190 {
            assert!(notice_frame(t, 900, true).1 >= notice_frame(t - 1, 900, true).1);
            assert!(notice_frame(900, t, true).0 <= notice_frame(900, t - 1, true).0);
        }
    }

    struct Paint {
        notice: Option<Notice>,
        scale: f64,
    }
    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain([0]).collect()
    }
    fn px(value: i32, scale: f64) -> i32 {
        (f64::from(value) * scale).round() as i32
    }
    unsafe fn draw_name(dc: HDC, value: &str, rect: &mut RECT, scale: f64, flags: u32) {
        let face = wide("Microsoft YaHei UI");
        let font = CreateFontW(
            -px(14, scale),
            0,
            0,
            0,
            600,
            0,
            0,
            0,
            DEFAULT_CHARSET as u32,
            OUT_DEFAULT_PRECIS as u32,
            CLIP_DEFAULT_PRECIS as u32,
            CLEARTYPE_QUALITY as u32,
            DEFAULT_PITCH as u32,
            face.as_ptr(),
        );
        let old = SelectObject(dc, font);
        SetTextColor(dc, 0x00faf6f1);
        SetBkMode(dc, TRANSPARENT as i32);
        let text = wide(value);
        DrawTextW(
            dc,
            text.as_ptr(),
            (text.len() - 1) as i32,
            rect,
            DT_SINGLELINE | DT_NOPREFIX | flags,
        );
        SelectObject(dc, old);
        DeleteObject(font);
    }
    unsafe fn notice_size(hwnd: HWND, name: &str, work: RECT, scale: f64) -> [i32; 2] {
        let mut area: RECT = zeroed();
        let dc = GetDC(hwnd);
        let width = if dc.is_null() {
            px(280, scale)
        } else {
            draw_name(dc, name, &mut area, scale, DT_CALCRECT);
            ReleaseDC(hwnd, dc);
            area.right + 2 * px(NAME_PADDING, scale)
        };
        [
            width.min(px(280, scale)).min(work.right - work.left).max(1),
            px(32, scale).min(work.bottom - work.top).max(1),
        ]
    }
    unsafe extern "system" fn wndproc(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if message == WM_NCCREATE {
            let create = &*(lparam as *const CREATESTRUCTW);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, create.lpCreateParams as isize);
        }
        match message {
            WM_MOUSEACTIVATE => MA_NOACTIVATE as isize,
            WM_NCHITTEST => HTTRANSPARENT as isize,
            WM_ERASEBKGND => 1,
            WM_PAINT => {
                let mut paint: PAINTSTRUCT = zeroed();
                let dc = BeginPaint(hwnd, &mut paint);
                let context = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Paint;
                let mut rect: RECT = zeroed();
                GetClientRect(hwnd, &mut rect);
                let fault = context.as_ref().and_then(|p| p.notice.as_ref()).is_some_and(|n| n.fault);
                let brush = CreateSolidBrush(if fault { COLOR_FAULT } else { COLOR_BG });
                FillRect(dc, &rect, brush);
                DeleteObject(brush);
                if let Some(Paint {
                    notice: Some(notice),
                    scale,
                }) = context.as_ref()
                {
                    let padding = px(NAME_PADDING, *scale).min(rect.right / 3);
                    rect.left += padding;
                    rect.right -= padding;
                    draw_name(
                        dc,
                        &notice.name,
                        &mut rect,
                        *scale,
                        DT_VCENTER | DT_END_ELLIPSIS,
                    );
                }
                EndPaint(hwnd, &paint);
                0
            }
            _ => DefWindowProcW(hwnd, message, wparam, lparam),
        }
    }
    pub(super) fn run(slot: Arc<Shared>) -> Result<(), String> {
        // Every HWND/GDI object is created, painted and destroyed on this thread.
        unsafe {
            let module = GetModuleHandleW(std::ptr::null());
            let class = wide("MotionStudio.ConfigurationNotice.v1");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: module,
                lpszClassName: class.as_ptr(),
                ..zeroed()
            };
            if RegisterClassW(&wc) == 0 {
                return Err(format!("无法注册配置提示窗口：{}", GetLastError()));
            }
            let mut paint = Paint {
                notice: None,
                scale: 1.,
            };
            let hwnd = CreateWindowExW(
                EX_STYLE,
                class.as_ptr(),
                wide("Motion Studio 配置提示").as_ptr(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                module,
                (&mut paint as *mut Paint).cast(),
            );
            if hwnd.is_null() {
                UnregisterClassW(class.as_ptr(), module);
                return Err(format!("无法创建配置提示窗口：{}", GetLastError()));
            }
            let mut deadline: Option<Instant> = None;
            let mut direction = 1;
            let mut anchor = [0, 0];
            let mut animate = false;
            let mut last_frame = (0, 245);
            loop {
                let (pending, dismiss, shutdown) = {
                    let mut state = slot.0.lock().map_err(|_| "配置提示线程不可用")?;
                    (
                        state.pending.take(),
                        std::mem::take(&mut state.dismiss),
                        state.shutdown,
                    )
                };
                if shutdown {
                    break;
                }
                if dismiss {
                    ShowWindow(hwnd, SW_HIDE);
                    deadline = None;
                }
                if let Some(notice) = pending {
                    let monitor = target_monitor(notice.monitor.as_deref());
                    let mut info: MONITORINFO = zeroed();
                    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
                    if GetMonitorInfoW(monitor, &mut info) == 0 {
                        continue;
                    }
                    let mut x = 96;
                    let mut y = 96;
                    let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
                    paint.scale = f64::from(x.max(96)) / 96.;
                    let work = info.rcWork;
                    let size = notice_size(hwnd, &notice.name, work, paint.scale);
                    let point = position(
                        [work.left, work.top, work.right, work.bottom],
                        size,
                        px(14, paint.scale), notice.position,
                    );
                    let mut enabled = 0i32;
                    animate = SystemParametersInfoW(
                        SPI_GETCLIENTAREAANIMATION, 0, (&mut enabled as *mut i32).cast(), 0,
                    ) != 0 && enabled != 0;
                    anchor = point;
                    direction = if matches!(notice.position, OverlayPosition::TopLeft | OverlayPosition::BottomLeft) { -1 } else { 1 };
                    last_frame = notice_frame(0, notice.duration.as_millis(), animate);
                    deadline = Some(Instant::now() + notice.duration);
                    paint.notice = Some(notice);
                    let region = CreateRoundRectRgn(
                        0,
                        0,
                        size[0] + 1,
                        size[1] + 1,
                        px(12, paint.scale),
                        px(12, paint.scale),
                    );
                    if SetWindowRgn(hwnd, region, 0) == 0 {
                        DeleteObject(region);
                    }
                    SetLayeredWindowAttributes(hwnd, 0, last_frame.1, LWA_ALPHA);
                    SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        point[0] + direction * px(last_frame.0, paint.scale),
                        point[1],
                        size[0],
                        size[1],
                        SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                    InvalidateRect(hwnd, std::ptr::null(), 0);
                }
                if let Some(end) = deadline {
                    let remaining = end.saturating_duration_since(Instant::now());
                    if remaining.is_zero() {
                        ShowWindow(hwnd, SW_HIDE);
                        deadline = None;
                        paint.notice = None;
                    } else if let Some(notice) = paint.notice.as_ref().filter(|_| animate) {
                        let elapsed = notice.duration.saturating_sub(remaining);
                        let frame = notice_frame(elapsed.as_millis(), remaining.as_millis(), true);
                        if frame.0 != last_frame.0 {
                            SetWindowPos(
                                hwnd, std::ptr::null_mut(),
                                anchor[0] + direction * px(frame.0, paint.scale), anchor[1], 0, 0,
                                SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
                            );
                        }
                        if frame.1 != last_frame.1 {
                            SetLayeredWindowAttributes(hwnd, 0, frame.1, LWA_ALPHA);
                        }
                        last_frame = frame;
                    }
                }
                let mut message: MSG = zeroed();
                while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                    TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
                let state = slot.0.lock().map_err(|_| "配置提示线程不可用")?;
                if state.pending.is_none() && !state.dismiss && !state.shutdown {
                    drop(
                        slot.1
                            .wait_timeout(
                                state,
                                Duration::from_millis(if deadline.is_some() { 16 } else { 250 }),
                            )
                            .map_err(|_| "配置提示线程不可用")?,
                    );
                }
            }
            DestroyWindow(hwnd);
            UnregisterClassW(class.as_ptr(), module);
        }
        Ok(())
    }
    #[cfg(test)]
    #[test]
    fn overlay_is_layered_click_through_nonactivating_and_absent_from_taskbar() {
        for flag in [
            WS_EX_LAYERED,
            WS_EX_TRANSPARENT,
            WS_EX_NOACTIVATE,
            WS_EX_TOOLWINDOW,
            WS_EX_TOPMOST,
        ] {
            assert_ne!(EX_STYLE & flag, 0);
        }
    }
}
#[cfg(not(windows))]
mod native {
    use super::*;
    pub(super) fn run(_: Arc<Shared>) -> Result<(), String> {
        Err("配置浮层目前仅支持 Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn category_switches_skip_notices_but_leave_preview_available() {
        let overlay = Overlay(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let mut settings: Settings = serde_json::from_str(r#"{"version":1}"#).unwrap();
        assert!(settings.notifications.mapping && settings.notifications.battery);
        assert!(!settings.notifications.connection && !settings.notifications.saved);
        assert!(!settings.auto_start_mapping && !settings.map_on_connect && !settings.stop_on_disconnect);
        settings.notifications.mapping = false;
        settings.notifications.fault = false;
        overlay.show_start(&settings, None).unwrap();
        overlay.show_stop(&settings).unwrap();
        overlay.show_fault(&settings).unwrap();
        assert!(overlay.0 .0.lock().unwrap().pending.is_none());
        settings.overlay_position = OverlayPosition::TopLeft;
        settings.notifications.monitor = Some("display-2".into());
        overlay.show(&settings, "Preview").unwrap();
        let notice = overlay.0 .0.lock().unwrap().pending.take().unwrap();
        assert_eq!(notice.position, OverlayPosition::TopLeft);
        assert_eq!(notice.monitor.as_deref(), Some("display-2"));
    }
    #[test]
    fn start_notice_is_localized_and_does_not_dismiss_a_replacement() {
        let overlay = Overlay(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let mut settings = Settings::default();
        overlay.show_stop(&settings).unwrap();
        assert_eq!(overlay.0 .0.lock().unwrap().pending.as_ref().unwrap().name, "映射已关闭");
        overlay.show_start(&settings, Some("竞速")).unwrap();
        {
            let slot = overlay.0 .0.lock().unwrap();
            let notice = slot.pending.as_ref().unwrap();
            assert_eq!(notice.name, "映射已开启 · 竞速");
            assert_eq!(notice.duration.as_millis(), 2500);
            assert!(!notice.fault);
        }
        overlay.dismiss_start();
        assert!(overlay.0 .0.lock().unwrap().pending.is_none());
        settings.language = motion_core::storage::Language::En;
        overlay.show_start(&settings, None).unwrap();
        assert_eq!(overlay.0 .0.lock().unwrap().pending.as_ref().unwrap().name, "Mapping started");
        overlay.show(&settings, "Other").unwrap();
        overlay.dismiss_start();
        assert_eq!(overlay.0 .0.lock().unwrap().pending.take().unwrap().name, "Other");
        settings.overlay_enabled = false;
        overlay.show_start(&settings, Some("Silent")).unwrap();
        assert!(overlay.0 .0.lock().unwrap().pending.is_none());
    }
    #[test]
    fn native_notice_keeps_user_names_and_respects_display_time() {
        let overlay = Overlay(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let settings = Settings {
            language: motion_core::storage::Language::En,
            overlay_duration_ms: 4000,
            ..Default::default()
        };
        overlay.show(&settings, "鼠标 & 体感").unwrap();
        let state = overlay.0 .0.lock().unwrap();
        let notice = state.pending.as_ref().unwrap();
        assert_eq!(notice.name, "鼠标 & 体感");
        assert_eq!(notice.duration.as_millis(), 4000);
    }
    #[test]
    fn background_fault_replaces_profile_once_and_respects_overlay_preference() {
        let overlay = Overlay(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let mut settings = Settings { language: motion_core::storage::Language::En, ..Default::default() };
        overlay.show(&settings, "Test").unwrap();
        overlay.show_fault(&settings).unwrap();
        let notice = overlay.0 .0.lock().unwrap().pending.take().unwrap();
        assert!(notice.fault && notice.name.contains("Motion Studio"));
        settings.overlay_enabled = false;
        overlay.show_fault(&settings).unwrap();
        assert!(overlay.0 .0.lock().unwrap().pending.is_none());
    }
    #[test]
    fn rapid_switches_replace_notice_and_disabling_discards_it() {
        let overlay = Overlay(Arc::new((Mutex::new(Slot::default()), Condvar::new())));
        let mut settings = Settings::default();
        overlay.show(&settings, "旧配置").unwrap();
        overlay.show(&settings, "新配置").unwrap();
        assert_eq!(
            overlay.0 .0.lock().unwrap().pending.as_ref().unwrap().name,
            "新配置"
        );
        overlay.dismiss();
        settings.overlay_enabled = false;
        overlay.show(&settings, "不能弹出").unwrap();
        assert!(overlay.0 .0.lock().unwrap().pending.is_none());
        overlay.shutdown();
    }
    #[test]
    fn bottom_right_handles_secondary_monitors_and_tiny_work_areas() {
        let work = [-1920, -1100, 0, -60];
        assert_eq!(position(work, [180,32], 14, OverlayPosition::TopLeft), [-1906,-1086]);
        assert_eq!(position(work, [180,32], 14, OverlayPosition::TopRight), [-194,-1086]);
        assert_eq!(position(work, [180,32], 14, OverlayPosition::BottomLeft), [-1906,-106]);
        assert_eq!(position([-1920, 0, 0, 1040], [180, 32], 14, OverlayPosition::BottomRight), [-194, 994]);
        assert_eq!(position([1920, -1080, 3840, 0], [180, 32], 14, OverlayPosition::BottomRight), [3646, -46]);
        assert_eq!(position([0, 0, 120, 32], [120, 32], 14, OverlayPosition::BottomRight), [0, 0]);
    }
    #[test]
    fn long_unicode_names_and_control_characters_cannot_change_notice_structure() {
        assert_eq!(label("游戏\n配置\0"), "游戏配置");
        assert_eq!(label(&"测".repeat(120)).chars().count(), 80);
        let settings: Settings = serde_json::from_str(r#"{"version":1}"#).unwrap();
        assert!(settings.overlay_enabled);
        assert_eq!(settings.overlay_duration_ms, 2500);
    }
}
