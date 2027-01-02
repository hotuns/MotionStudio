//! The engine owns selection and output. This surface can only display the latest status.
use motion_core::engine::radial::View;
use std::sync::{mpsc, Mutex};

#[derive(Default)]
pub struct Display(Mutex<Option<mpsc::Sender<View>>>);
impl Display {
    pub fn update(&self, view: Option<&View>) {
        let Ok(mut slot) = self.0.lock() else { return };
        let Some(view) = view else {
            slot.take();
            return;
        };
        if slot
            .as_ref()
            .is_some_and(|tx| tx.send(view.clone()).is_ok())
        {
            return;
        }
        #[cfg(windows)]
        {
            let (tx, rx) = mpsc::channel();
            let _ = tx.send(view.clone());
            if std::thread::Builder::new()
                .name("radial-menu".into())
                .spawn(move || native::run(rx))
                .is_ok()
            {
                *slot = Some(tx);
            }
        }
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use crate::{
        crosshair::native::present,
        overlay::native::{target_monitor, EX_STYLE},
    };
    use std::{
        mem::zeroed,
        ptr::{null, null_mut},
        time::Duration,
    };
    use windows_sys::Win32::{Foundation::*, Graphics::Gdi::*, UI::WindowsAndMessaging::*};

    unsafe fn label(dc: HDC, x: i32, y: i32, width: i32, height: i32, value: &str, color: u32) {
        let font = CreateFontW(
            -height,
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
            ANTIALIASED_QUALITY as u32,
            DEFAULT_PITCH as u32,
            windows_sys::core::w!("Microsoft YaHei UI"),
        );
        let old = SelectObject(dc, font);
        SetTextColor(dc, color);
        SetBkMode(dc, TRANSPARENT as i32);
        let mut rect = RECT {
            left: x - width / 2,
            top: y - height,
            right: x + width / 2,
            bottom: y + height,
        };
        let text: Vec<u16> = value.encode_utf16().collect();
        DrawTextW(
            dc,
            text.as_ptr(),
            text.len() as i32,
            &mut rect,
            DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS,
        );
        SelectObject(dc, old);
        DeleteObject(font);
    }
    unsafe fn render(dc: HDC, pixels: &mut [u32], size: i32, view: &View) {
        let n = view.labels.len();
        let radius = size / 2;
        let unit = std::f32::consts::TAU / n as f32;
        pixels.fill(0);
        let pen = CreatePen(PS_SOLID, (size / 112).max(1), 0x001b120d);
        let prev = SelectObject(dc, pen);
        let at = |angle: f32, d: f32| {
            (
                radius + (angle.sin() * d).round() as i32,
                radius - (angle.cos() * d).round() as i32,
            )
        };
        for (i, name) in view.labels.iter().enumerate() {
            let angle = i as f32 * unit;
            let a = at(angle + unit / 2., radius as f32);
            let b = at(angle - unit / 2., radius as f32);
            let color = match (view.selected == Some(i), name.is_empty()) {
                (true, false) => 0x00df6720,
                (true, true) => 0x00635245,
                (false, true) => 0x00251b14,
                _ => 0x00403225,
            };
            let brush = CreateSolidBrush(color);
            let old = SelectObject(dc, brush);
            Pie(dc, 2, 2, size - 2, size - 2, a.0, a.1, b.0, b.1);
            SelectObject(dc, old);
            DeleteObject(brush);
        }
        let hub = CreateSolidBrush(0x00211810);
        let old = SelectObject(dc, hub);
        let r = size * 21 / 100;
        Ellipse(dc, radius - r, radius - r, radius + r, radius + r);
        SelectObject(dc, old);
        DeleteObject(hub);
        SelectObject(dc, prev);
        DeleteObject(pen);
        let font = (size / 25).max(10);
        for (i, name) in view.labels.iter().enumerate() {
            let (x, y) = at(i as f32 * unit, size as f32 * 0.354);
            let w = if n == 12 {
                size * 15 / 100
            } else {
                size * 19 / 100
            };
            label(
                dc,
                x,
                y,
                w,
                font,
                if name.is_empty() { "—" } else { name },
                if name.is_empty() {
                    0x00958578
                } else {
                    0xffffff
                },
            );
        }
        let selected = view
            .selected
            .and_then(|i| view.labels.get(i))
            .filter(|v| !v.is_empty());
        label(
            dc,
            radius,
            radius - font,
            r * 17 / 10,
            font,
            if view.left { "LS" } else { "RS" },
            0x00ffd089,
        );
        label(
            dc,
            radius,
            radius + font,
            r * 17 / 10,
            font + 2,
            selected.map_or("×", String::as_str),
            0xffffff,
        );
        GdiFlush();
        for px in pixels {
            if *px != 0 {
                *px |= 0xff000000;
            }
        }
    }

    pub(super) fn run(rx: mpsc::Receiver<View>) {
        unsafe {
            let monitor = target_monitor(None);
            let mut info: MONITORINFO = zeroed();
            info.cbSize = size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return;
            }
            let r = info.rcMonitor;
            let size = ((r.right - r.left).min(r.bottom - r.top) * 42 / 100).clamp(200, 760);
            let pos = POINT {
                x: r.left + (r.right - r.left - size) / 2,
                y: r.top + (r.bottom - r.top - size) / 2,
            };
            let hwnd = CreateWindowExW(
                EX_STYLE,
                windows_sys::core::w!("STATIC"),
                null(),
                WS_POPUP,
                pos.x,
                pos.y,
                size,
                size,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            );
            if hwnd.is_null() {
                return;
            }
            let mut last = None;
            let mut msg: MSG = zeroed();
            while let Ok(mut v) = rx.recv_timeout(Duration::from_millis(500)) {
                while let Ok(next) = rx.try_recv() {
                    v = next;
                }
                while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    DispatchMessageW(&msg);
                }
                if last.as_ref() == Some(&v) {
                    continue;
                }
                if !matches!(v.labels.len(), 4 | 6 | 8 | 12) {
                    break;
                }
                if !present(hwnd, pos, size, |dc, bits| render(dc, bits, size, &v)) {
                    break;
                }
                if last.is_none() {
                    ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                }
                last = Some(v);
            }
            DestroyWindow(hwnd);
        }
    }
}
