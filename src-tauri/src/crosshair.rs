//! Independent click-through desktop layer. Never opens a game or a controller.
use crate::client::Client;
use motion_core::{
    protocol::Status,
    storage::{Crosshair, CrosshairMode, CrosshairShape},
};
use std::sync::{mpsc, Arc, Weak};

#[derive(Clone)]
pub struct Display(mpsc::Sender<Option<Crosshair>>);
impl Display {
    pub fn start(client: &Arc<Client>) -> Self {
        let (tx, rx) = mpsc::channel();
        #[cfg(windows)]
        {
            let weak = Arc::downgrade(client);
            std::thread::spawn(move || native::run(rx, weak));
        }
        Self(tx)
    }
    pub fn configure(&self, c: &Crosshair) -> Result<(), String> {
        if !c.enabled {
            self.hide();
            return Ok(());
        }
        self.0
            .send(Some(c.clone()))
            .map_err(|_| "Crosshair display unavailable".to_string())
    }
    pub fn hide(&self) {
        let _ = self.0.send(Some(Crosshair::default()));
    }
    pub fn close(&self) {
        let _ = self.0.send(None);
    }
}

#[derive(Default)]
struct Gate {
    baseline: Option<((u32, u64, u32), bool)>,
}
impl Gate {
    fn visible(&mut self, c: &Crosshair, s: &Status, restarts: u32, fresh: bool) -> bool {
        if c.mode == CrosshairMode::Always {
            return true;
        }
        let Some(device) = s.device.as_ref().filter(|_| {
            fresh
                && matches!(s.state.as_str(), "running" | "observing")
                && !s.ui_navigation
                && !s.binding_capture
                && s.curve_probe.is_none()
        }) else {
            self.baseline = None;
            return false;
        };
        let Some(i) = c.input_index() else {
            return false;
        };
        if c.mode == CrosshairMode::Hold {
            let n = motion_core::profile::BUTTONS.len();
            return if i < n {
                s.buttons.get(i) == Some(&true)
            } else {
                s.axes[4 + i - n] > 0.6
            };
        }
        let key = (restarts, s.reconnects, device.id);
        let bit = s.press_parity & (1 << i) != 0;
        if self.baseline.is_none_or(|(k, _)| k != key) {
            self.baseline = Some((key, bit));
        }
        self.baseline.unwrap().1 != bit
    }
}

// Premultiplied BGRA for UpdateLayeredWindow. Supersample edges only on style changes.
fn pixels(c: &Crosshair) -> Vec<u32> {
    let size = c.size;
    let color = u32::from_str_radix(&c.color[1..], 16).unwrap();
    let r = size as f32 / 2.;
    let line = (size as f32 / 8.).clamp(1., 4.);
    let mut data = Vec::with_capacity((size * size) as usize);
    for y in 0..size {
        for x in 0..size {
            let mut coverage = 0;
            for j in 0..4 {
                for i in 0..4 {
                    let dx = (x as f32 + (i as f32 + 0.5) / 4. - r).abs();
                    let dy = (y as f32 + (j as f32 + 0.5) / 4. - r).abs();
                    let d2 = dx * dx + dy * dy;
                    if match c.shape {
                        CrosshairShape::Dot => d2 <= r * r,
                        CrosshairShape::Cross => dx.min(dy) <= line / 2.,
                        CrosshairShape::Ring => d2 <= r * r && d2 >= (r - line).powi(2),
                    } {
                        coverage += 1;
                    }
                }
            }
            let a = (coverage * c.opacity * 255 + 800) / 1600;
            let premul = |shift: u32| (((color >> shift) & 255) * a + 127) / 255;
            data.push(a << 24 | premul(16) << 16 | premul(8) << 8 | premul(0));
        }
    }
    data
}

#[cfg(windows)]
pub(crate) mod native {
    use super::*;
    use crate::overlay::native::{target_monitor, EX_STYLE};
    use std::{
        mem::zeroed,
        ptr::{null, null_mut},
        time::Duration,
    };
    use windows_sys::Win32::{Foundation::*, Graphics::Gdi::*, UI::WindowsAndMessaging::*};

    unsafe fn paint(hwnd: HWND, c: &Crosshair, pos: POINT) -> bool {
        present(hwnd, pos, c.size as i32, |_, bits| bits.copy_from_slice(&pixels(c)))
    }

    pub(crate) unsafe fn present(hwnd: HWND, pos: POINT, n: i32, paint: impl FnOnce(HDC, &mut [u32])) -> bool {
        let mut info: BITMAPINFO = zeroed();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: n,
            biHeight: -n,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..zeroed()
        };
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return false;
        }
        let mut bits = null_mut();
        let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        let mut ok = false;
        if !bmp.is_null() {
            let old = SelectObject(dc, bmp);
            if !bits.is_null() && !old.is_null() {
                paint(dc, std::slice::from_raw_parts_mut(bits.cast(), (n*n) as usize));
                let blend = BLENDFUNCTION {
                    BlendOp: 0,
                    BlendFlags: 0,
                    SourceConstantAlpha: 255,
                    AlphaFormat: 1,
                };
                ok = UpdateLayeredWindow(
                    hwnd,
                    null_mut(),
                    &pos,
                    &SIZE { cx: n, cy: n },
                    dc,
                    &POINT { x: 0, y: 0 },
                    0,
                    &blend,
                    ULW_ALPHA,
                ) != 0;
            }
            SelectObject(dc, old);
            DeleteObject(bmp);
        }
        DeleteDC(dc);
        ok
    }

    pub(super) fn run(rx: mpsc::Receiver<Option<Crosshair>>, client: Weak<Client>) {
        let mut cfg = Crosshair::default();
        let mut gate = Gate::default();
        let mut shown = None;
        unsafe {
            let mut hwnd: HWND = null_mut();
            loop {
                let update = if !cfg.enabled {
                    rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
                } else {
                    rx.recv_timeout(Duration::from_millis(
                        if cfg.mode == CrosshairMode::Always {
                            200
                        } else {
                            16
                        },
                    ))
                };
                match update {
                    Ok(Some(next)) => {
                        if cfg == next {
                            continue;
                        }
                        if cfg.mode != next.mode || cfg.button != next.button || !next.enabled {
                            gate = Gate::default();
                        }
                        cfg = next;
                        shown = None;
                        if !cfg.enabled {
                            if !hwnd.is_null() {
                                DestroyWindow(hwnd);
                                hwnd = null_mut();
                            }
                            continue;
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => (),
                    _ => break,
                }
                let Some(client) = client.upgrade() else {
                    break;
                };
                let visible = if cfg.mode == CrosshairMode::Always {
                    true
                } else {
                    let Ok(s) = client.snapshot.lock() else { break };
                    gate.visible(
                        &cfg,
                        &s.status,
                        s.restart_count,
                        s.engine_ready
                            && s.status_seen
                                .is_some_and(|t| t.elapsed() < Duration::from_millis(500)),
                    )
                };
                let mut msg: MSG = zeroed();
                while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                    DispatchMessageW(&msg);
                }
                if !visible {
                    if !hwnd.is_null() && IsWindowVisible(hwnd) != 0 {
                        ShowWindow(hwnd, SW_HIDE);
                    }
                    shown = None;
                    continue;
                }
                let monitor = target_monitor(cfg.monitor.as_deref());
                let mut info: MONITORINFO = zeroed();
                info.cbSize = size_of::<MONITORINFO>() as u32;
                if GetMonitorInfoW(monitor, &mut info) == 0 {
                    continue;
                }
                let r = info.rcMonitor;
                let n = cfg.size as i32;
                let (x, y) = (
                    r.left + (r.right - r.left - n) / 2,
                    r.top + (r.bottom - r.top - n) / 2,
                );
                let key = (x, y, GetForegroundWindow());
                if shown == Some(key) {
                    continue;
                }
                if hwnd.is_null() {
                    hwnd = CreateWindowExW(
                        EX_STYLE,
                        windows_sys::core::w!("STATIC"),
                        null(),
                        WS_POPUP,
                        x,
                        y,
                        n,
                        n,
                        null_mut(),
                        null_mut(),
                        null_mut(),
                        null(),
                    );
                }
                if hwnd.is_null() || !paint(hwnd, &cfg, POINT { x, y }) {
                    client.log(format!("Crosshair display error: {}", GetLastError()));
                    if !hwnd.is_null() {
                        DestroyWindow(hwnd);
                        hwnd = null_mut();
                    }
                    cfg.enabled = false;
                    continue;
                }
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    x,
                    y,
                    n,
                    n,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
                shown = Some(key);
            }
            if !hwnd.is_null() {
                DestroyWindow(hwnd);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn toggle_tracks_short_taps_and_resets_on_stale_input() {
        let mut gate = Gate::default();
        let mut c = Crosshair {
            mode: CrosshairMode::Toggle,
            button: "south".into(),
            ..Default::default()
        };
        let mut s = Status::default();
        s.state = "running".into();
        s.device = Some(
            serde_json::from_value(serde_json::json!({
                "id":1,"name":"Synthetic","path":"test://controller","vendor":0,"product":0,
                "origin":"physical","gamepad":true,"gyro":false,"accelerometer":false,
                "buttons":[],"open_error":null
            }))
            .unwrap(),
        );
        assert!(!gate.visible(&c, &s, 0, true));
        s.press_parity ^= 1;
        assert!(gate.visible(&c, &s, 0, true));
        s.press_parity ^= 2;
        assert!(gate.visible(&c, &s, 0, true));
        assert!(!gate.visible(&c, &s, 0, false));
        assert!(!gate.visible(&c, &s, 0, true));
        s.press_parity ^= 1;
        assert!(gate.visible(&c, &s, 0, true));
        s.reconnects += 1;
        assert!(!gate.visible(&c, &s, 0, true));
        c.mode = CrosshairMode::Hold;
        c.button = "left_trigger".into();
        s.axes[4] = 0.7;
        assert!(gate.visible(&c, &s, 0, true));
        s.axes[4] = 0.;
        assert!(!gate.visible(&c, &s, 0, true));
    }
    #[test]
    fn masks_and_limits() {
        use motion_core::storage::ControllerOverlaySettings;
        let mut s: ControllerOverlaySettings = serde_json::from_str("{}").unwrap();
        assert!(!s.crosshair.enabled);
        s.crosshair.size = 16;
        s.crosshair.opacity = 50;
        s.crosshair.color = "#ff0000".into();
        for (shape, center) in [
            (CrosshairShape::Dot, true),
            (CrosshairShape::Cross, true),
            (CrosshairShape::Ring, false),
        ] {
            s.crosshair.shape = shape;
            let p = pixels(&s.crosshair);
            assert_eq!(p[8 * 16 + 8] == 0x80800000, center);
            assert_eq!(p[0], 0);
            // Well inside the disc, clear of both the ring's antialiased edge and the cross.
            assert_eq!(p[4 * 16 + 5] != 0, shape == CrosshairShape::Dot);
            assert!(p[7] != 0);
            assert_eq!(p[8 * 16 + 4] != 0, shape != CrosshairShape::Ring);
        }
        s.validate().unwrap();
        s.crosshair.color = "#12345g".into();
        assert!(s.validate().is_err());
    }
}
