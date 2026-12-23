//! One scan at a time. The WebView can be throttled while the game has focus,
//! so it only starts, observes and cancels the native worker.
mod analysis;
mod capture;

use crate::{client::Snapshot, game_windows, plugins, AppState};
use analysis::{Fit, Reading, Sample, Tracker};
use capture::Capture;
use motion_core::{
    protocol::{
        Command, CurveProbePhase as Phase, CurveProbeStatus, CURVE_SAMPLE_MS, CURVE_SCAN_LEVELS,
    },
    sdl::InputOrigin,
    stick_response::RightStickCurve,
    storage::Language,
};
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{State, WebviewWindow};
use uuid::Uuid;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{GetForegroundWindow, IsWindowVisible},
};

type ScanResult<T> = Result<T, &'static str>;
const CHANGED: &str = "mapping_changed";
const CANCELLED: &str = "cancelled";
const TIMEOUT: &str = "engine_timeout";
const WAIT: Duration = Duration::from_secs(20);
const COUNTDOWN: Duration = Duration::from_secs(3);
const SETTLE_MS: i64 = 300;

#[derive(Deserialize)]
pub(crate) struct Request {
    id: Uuid,
    path: String,
    profile_id: String,
    revision: u64,
    reconnects: u64,
    restart_count: u32,
    #[serde(default)]
    verify: bool,
}

#[derive(Clone, Serialize)]
pub(crate) struct Report {
    stage: &'static str,
    completed: usize,
    total: usize,
    percent: u8,
    left: bool,
    rows: Vec<Sample>,
    verifying: bool,
    verified: Vec<Sample>,
    fit: Option<Fit>,
    error: Option<&'static str>,
}

struct Job {
    request: Request,
    cancelled: AtomicBool,
    report: Mutex<Report>,
}

#[derive(Clone, Default)]
pub struct Scanner(Arc<Mutex<Option<Arc<Job>>>>);

impl Scanner {
    fn current(&self) -> Option<Arc<Job>> {
        self.0.lock().ok()?.clone()
    }
    pub(crate) fn active(&self) -> bool {
        self.current().is_some_and(|job| job.active())
    }
    pub(crate) fn cancel(&self) {
        if let Some(job) = self.current() {
            job.cancelled.store(true, Ordering::Release);
        }
    }
    fn claim(&self, request: Request) -> ScanResult<Arc<Job>> {
        let mut current = self.0.lock().map_err(|_| "busy")?;
        if current
            .as_ref()
            .is_some_and(|job| job.active() || job.request.id == request.id)
        {
            return Err("busy");
        }
        let total = CURVE_SCAN_LEVELS.len() * if request.verify { 4 } else { 2 };
        let job = Arc::new(Job {
            request,
            cancelled: AtomicBool::new(false),
            report: Mutex::new(Report {
                stage: "waiting",
                completed: 0,
                total,
                percent: 0,
                left: false,
                rows: Vec::new(),
                verified: Vec::new(),
                verifying: false,
                fit: None,
                error: None,
            }),
        });
        *current = Some(job.clone());
        Ok(job)
    }
    fn find(&self, id: Uuid) -> ScanResult<Arc<Job>> {
        self.current()
            .filter(|job| job.request.id == id)
            .ok_or(CANCELLED)
    }
}

#[tauri::command]
pub(crate) fn start_curve_scan(
    window: WebviewWindow,
    state: State<'_, AppState>,
    request: Request,
) -> ScanResult<()> {
    if window.label() != "main"
        || request.id.is_nil()
        || !request.path.to_lowercase().ends_with(".exe")
        || motion_core::game_detection::is_launcher(&request.path.to_lowercase())
    {
        return Err("invalid_target");
    }
    let job = state.curve_scan.claim(request)?;
    let state = state.inner().clone();
    let task = job.clone();
    thread::Builder::new()
        .name("curve-scan".into())
        .spawn(move || {
            let result =
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| task.run(&state)))
                    .unwrap_or(Err("capture_failed"));
            task.finish(result);
            if task.cancelled.load(Ordering::Acquire) {
                return;
            }
            if task.report.lock().unwrap().fit.is_some() {
                notice(&state, "摇杆曲线测量完成", "Stick scan complete");
            } else {
                notice(
                    &state,
                    "测量已停止，请回到 MS 查看",
                    "Scan stopped · Check Motion Studio",
                );
            }
        })
        .map_err(|_| {
            job.finish(Err("capture_failed"));
            "capture_failed"
        })?;
    Ok(())
}

#[tauri::command]
pub(crate) fn curve_scan_status(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: Uuid,
) -> ScanResult<Report> {
    if window.label() != "main" {
        return Err(CANCELLED);
    }
    Ok(state
        .curve_scan
        .find(id)?
        .report
        .lock()
        .map_err(|_| CANCELLED)?
        .clone())
}

#[tauri::command]
pub(crate) fn cancel_curve_scan(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: Uuid,
) -> ScanResult<()> {
    if window.label() != "main" {
        return Err(CANCELLED);
    }
    state
        .curve_scan
        .find(id)?
        .cancelled
        .store(true, Ordering::Release);
    Ok(())
}

fn notice(state: &AppState, zh: &str, en: &str) {
    if let Ok(settings) = state.settings.lock() {
        let _ = state.overlay.show(
            &settings,
            if settings.language == Language::En {
                en
            } else {
                zh
            },
        );
    }
}

// Hold the exact process and HWND after the user switches to the selected executable.
struct Target {
    process: game_windows::Process,
    hwnd: HWND,
}
impl Target {
    fn check(&self) -> ScanResult<()> {
        if unsafe { GetForegroundWindow() == self.hwnd && IsWindowVisible(self.hwnd) != 0 }
            && game_windows::window_pid(self.hwnd) == Some(self.process.pid)
            && self.process.alive()
        {
            Ok(())
        } else {
            Err("lost_focus")
        }
    }
}

impl Request {
    fn validate(&self, snapshot: &Snapshot) -> ScanResult<()> {
        let s = &snapshot.status;
        if snapshot.restart_count != self.restart_count
            || s.revision != self.revision
            || s.reconnects != self.reconnects
            || s.profile_id.as_deref() != Some(self.profile_id.as_str())
            || !snapshot.engine_ready
            || !s.emitting
            || s.state != "running"
            || s.ui_navigation
            || s.binding_capture
            || s.training.is_some()
            || s.motion.measuring.is_some()
            || !s.active_layers.is_empty()
            || s.haptic_probe.as_ref().is_some_and(|p| p.running)
            || !s
                .device
                .as_ref()
                .is_some_and(|d| d.gamepad && d.origin == InputOrigin::Physical)
            || !s.output_gamepad.as_ref().is_some_and(|pad| pad.connected)
        {
            return Err(CHANGED);
        }
        if !snapshot
            .status_seen
            .is_some_and(|seen| seen.elapsed() < Duration::from_millis(750))
        {
            return Err(TIMEOUT);
        }
        Ok(())
    }
}

// Also release on a lost acknowledgement, early return or unwind. The engine
// checks the session token and gives each individual pulse its own deadline.
struct Reservation<'a> {
    request: &'a Request,
    state: &'a AppState,
    released: bool,
}
impl Reservation<'_> {
    fn controls(&mut self, active: bool) -> ScanResult<()> {
        self.state
            .client
            .request(Command::SetCalibrationControls {
                session_id: self.request.id,
                expected_revision: self.request.revision,
                active,
                curve: true,
                scan: true,
            })
            .map_err(|_| if active { "not_ready" } else { TIMEOUT })?;
        self.released = !active;
        Ok(())
    }
}
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        if !self.released {
            let _ = self.controls(false);
        }
    }
}

impl Job {
    fn active(&self) -> bool {
        self.report.lock().is_ok_and(|r| r.stage != "done")
    }
    fn finish(&self, result: ScanResult<Fit>) {
        let mut r = self.report.lock().unwrap();
        r.stage = "done";
        match result {
            _ if self.cancelled.load(Ordering::Acquire) => r.error = Some(CANCELLED),
            Ok(fit) => r.fit = Some(fit),
            Err(code) => r.error = Some(code),
        }
    }
    fn check(&self, state: &AppState) -> ScanResult<Option<CurveProbeStatus>> {
        if self.cancelled.load(Ordering::Acquire) {
            return Err(CANCELLED);
        }
        let snapshot = state.client.snapshot.lock().map_err(|_| CHANGED)?;
        self.request.validate(&snapshot)?;
        let probe = snapshot.status.curve_probe.clone();
        if let Some(p) = &probe {
            if p.session_id != self.request.id {
                return Err("busy");
            }
            if !p.centered || matches!(p.phase, Phase::Interrupted | Phase::Returning) {
                return Err("interrupted");
            }
        }
        Ok(probe)
    }
    fn probe(&self, state: &AppState) -> ScanResult<CurveProbeStatus> {
        self.check(state)?.ok_or(CHANGED)
    }
    fn run(&self, state: &AppState) -> ScanResult<Fit> {
        {
            let _operation = state.operations.try_lock().map_err(|_| "busy")?;
            if !plugins::enabled(&state.store.root, "curvescan") {
                return Err("disabled");
            }
            if state.game_calibration.is_open() || self.check(state)?.is_some() {
                return Err("busy");
            }
        }
        let mut reservation = Reservation {
            request: &self.request,
            state,
            released: false,
        };
        reservation.controls(true)?;
        let start = Instant::now();
        while self.check(state)?.is_none() {
            if start.elapsed() >= Duration::from_secs(1) {
                return Err(TIMEOUT);
            }
            thread::sleep(Duration::from_millis(10));
        }
        let target = loop {
            self.probe(state)?;
            if start.elapsed() >= WAIT {
                return Err("focus_timeout");
            }
            let hwnd = unsafe { GetForegroundWindow() };
            if let Some(process) = game_windows::foreground().filter(|p| {
                p.pid != std::process::id()
                    && p.path.to_lowercase() == self.request.path.to_lowercase()
            }) {
                let target = Target { process, hwnd };
                target.check()?;
                break target;
            }
            thread::sleep(Duration::from_millis(60));
        };
        let mut capture = Capture::open(target.hwnd)?;
        let result = self.measure(state, &target, &mut capture);
        // Return control before a potentially blocking WGC/COM teardown.
        reservation.controls(false)?;
        result
    }
    fn measure(&self, state: &AppState, target: &Target, capture: &mut Capture) -> ScanResult<Fit> {
        self.report.lock().unwrap().stage = "countdown";
        let mut baseline = Tracker::default();
        let start = Instant::now();
        let mut last = clock()?;
        notice(state, "3 秒后试转 · B 取消", "Turning in 3 s · B cancels");
        while start.elapsed() < COUNTDOWN {
            target.check()?;
            self.probe(state)?;
            if let Some(frame) = capture.next()? {
                last = frame.time_100ns;
                if start.elapsed() >= COUNTDOWN - Duration::from_millis(750) {
                    baseline.push(frame);
                }
            }
            thread::sleep(Duration::from_millis(3));
        }
        fresh(clock()?, last)?;
        if baseline.finish()?.speed.abs() > 6. {
            return Err("drifting");
        }
        drop(baseline);
        self.pass(state, target, capture, None)?;
        let fit = analysis::fit(&self.report.lock().unwrap().rows)?;
        if self.request.verify {
            // Keep the same capture, session and push sequence. The candidate never
            // enters the active profile, even if this pass is interrupted.
            notice(
                state,
                "正在复测补偿效果 · B 取消",
                "Checking compensation · B cancels",
            );
            self.pass(state, target, capture, Some(&fit.curve()))?;
            let report = self.report.lock().unwrap();
            analysis::fit(&report.verified)?;
        }
        Ok(fit)
    }

    fn pass(
        &self,
        state: &AppState,
        target: &Target,
        capture: &mut Capture,
        curve: Option<&RightStickCurve>,
    ) -> ScanResult<()> {
        let mut push = self.report.lock().unwrap().completed as u64;
        // Full travel first: detect menus, still frames and missing output before
        // spending time at low travel. Keep each opposing pair together.
        for percent in CURVE_SCAN_LEVELS.into_iter().rev() {
            let travel = curve.map(|c| c.compensation_travel(f32::from(percent) / 100.));
            let mut leg = |left| {
                push += 1;
                {
                    let mut r = self.report.lock().unwrap();
                    r.stage = "turning";
                    r.verifying = curve.is_some();
                    r.percent = percent;
                    r.left = left;
                }
                let reading = self.sample(state, target, capture, push, percent, left, travel)?;
                self.report.lock().unwrap().completed += 1;
                Ok::<_, &'static str>(reading)
            };
            let row = Sample {
                percent,
                left: leg(true)?,
                right: leg(false)?,
            };
            let mut r = self.report.lock().unwrap();
            if percent == 100 && curve.is_some() {
                check_reference(r.rows.last().ok_or("incomplete")?, &row)?;
            }
            let rows = if curve.is_some() {
                &mut r.verified
            } else {
                &mut r.rows
            };
            rows.insert(0, row);
            if percent == 100 {
                analysis::check_full(&rows[0])?;
            }
        }
        target.check()?;
        self.probe(state)?;
        Ok(())
    }

    fn sample(
        &self,
        state: &AppState,
        target: &Target,
        capture: &mut Capture,
        push: u64,
        percent: u8,
        left: bool,
        travel: Option<f32>,
    ) -> ScanResult<Reading> {
        let previous = self.probe(state)?;
        if previous.push + 1 != push || !matches!(previous.phase, Phase::Ready | Phase::Finished) {
            return Err(CHANGED);
        }
        target.check()?;
        let start = Instant::now();
        let before = clock()?;
        state
            .client
            .request(Command::StartCurveSample {
                session_id: self.request.id,
                expected_revision: self.request.revision,
                push,
                percent,
                reverse: left,
                travel,
                target_hwnd: target.hwnd as u64,
                target_pid: target.process.pid,
                expires_ms: unsafe {
                    windows_sys::Win32::System::SystemInformation::GetTickCount64()
                } + 200,
            })
            .map_err(|_| "interrupted")?;
        // Use the same QPC timebase as WGC. Accept only the central portion
        // guaranteed to be inside this turn, even after a slow engine reply.
        let after = clock()?;
        let mut tracker = Tracker::default();
        let mut turning = false;
        let mut last = before;
        loop {
            target.check()?;
            let p = self.probe(state)?;
            if start.elapsed() > Duration::from_millis(CURVE_SAMPLE_MS + 450) {
                return Err(TIMEOUT);
            }
            fresh(clock()?, last)?;
            if p.push == push {
                match p.phase {
                    Phase::Turning => turning = true,
                    Phase::Finished if turning => break,
                    _ => return Err("interrupted"),
                }
            } else if p.push != previous.push || turning {
                return Err(CHANGED);
            }
            if let Some(frame) = capture.next()? {
                last = frame.time_100ns;
                if turning && usable(frame.time_100ns, before, after) {
                    tracker.push(frame);
                }
            }
            thread::sleep(Duration::from_millis(3));
        }
        tracker.finish()
    }
}

fn check_reference(original: &Sample, retest: &Sample) -> ScanResult<()> {
    analysis::check_full(retest)?;
    let span = |s: &Sample| s.left.speed - s.right.speed;
    let ratio = span(retest) / span(original);
    if !(0.90..=1.10).contains(&ratio) {
        return Err("reference_changed");
    }
    Ok(())
}

fn fresh(now: i64, last: i64) -> ScanResult<()> {
    if !(0..=350 * 10_000).contains(&now.saturating_sub(last)) {
        return Err("few_frames");
    }
    Ok(())
}
fn usable(frame: i64, before: i64, after: i64) -> bool {
    frame >= after + SETTLE_MS * 10_000 && frame < before + (CURVE_SAMPLE_MS as i64 - 40) * 10_000
}
fn clock() -> ScanResult<i64> {
    let (mut ticks, mut hz) = (0, 0);
    unsafe {
        QueryPerformanceFrequency(&mut hz).map_err(|_| TIMEOUT)?;
        QueryPerformanceCounter(&mut ticks).map_err(|_| TIMEOUT)?;
    }
    Ok((i128::from(ticks) * 10_000_000 / i128::from(hz)) as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> Request {
        Request {
            id: Uuid::new_v4(),
            path: "game.exe".into(),
            profile_id: "a".into(),
            revision: 13,
            reconnects: 1,
            restart_count: 0,
            verify: false,
        }
    }
    #[test]
    fn verification_uses_the_same_full_speed_and_session() {
        let mut req = request();
        req.verify = true;
        let job = Scanner::default().claim(req).unwrap();
        assert_eq!(job.report.lock().unwrap().total, 44);
        let full = |speed| Sample {
            percent: 100,
            left: Reading { speed, pairs: 30 },
            right: Reading {
                speed: -speed,
                pairs: 30,
            },
        };
        assert!(check_reference(&full(600.), &full(610.)).is_ok());
        assert_eq!(
            check_reference(&full(600.), &full(500.)),
            Err("reference_changed")
        );
        assert_eq!(
            check_reference(&full(600.), &full(-600.)),
            Err("reference_changed")
        );
    }
    #[test]
    fn session_ownership_and_stale_cancellation() {
        let scanner = Scanner::default();
        let first = scanner.claim(request()).unwrap();
        assert!(scanner.active() && scanner.claim(request()).is_err());
        scanner.cancel();
        assert!(first.cancelled.load(Ordering::Acquire) && scanner.active());
        first.finish(Err("lost_focus"));
        assert_eq!(first.report.lock().unwrap().error, Some(CANCELLED));
        let second = scanner.claim(request()).unwrap();
        assert!(scanner.find(first.request.id).is_err());
        assert!(!second.cancelled.load(Ordering::Acquire));
    }
    #[test]
    fn excludes_stale_frames_and_slow_acknowledgements() {
        let now = 10_000_000;
        let ms = 10_000;
        assert!(fresh(now, now - 20 * ms).is_ok());
        assert!(fresh(now, now - 351 * ms).is_err());
        assert!(fresh(now, now + ms).is_err());
        assert!(!usable(now - ms, now, now));
        assert!(!usable(now + 310 * ms, now, now + 50 * ms));
        assert!(usable(now + 400 * ms, now, now + 50 * ms));
        assert!(!usable(now + 1040 * ms, now, now + 50 * ms));
        assert!(!usable(now + 1050 * ms, now, now + 900 * ms));
    }
}
