use crate::engine::{ImuState, Frame, PadState};
use anyhow::{bail, Result};
use std::collections::BTreeSet;
use std::time::Instant;
pub const OUTPUT_MUTEX: &str = "Local\\MotionStudioOutput";
mod button_trace;
mod preview;
mod split;
pub use button_trace::{PadButtonEdge, PadButtonSource};
pub(crate) use preview::{KeyMouseTrace, MouseTrace};
use preview::PadTrace;
pub use preview::{KeyMousePreview, MouseTracePoint, OutputPreview};
pub use split::SplitSink;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutputBackend {
    #[default]
    HidMaestro,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GamepadBackend {
    #[default]
    HidMaestro,
    UsbIp,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct GamepadStatus {
    pub target: crate::profile::GamepadTarget,
    pub backend: GamepadBackend,
    pub connected: bool,
    /// Zero-based native XInput player index, when the backend exposes it.
    pub player_index: Option<u32>,
    /// Timestamped USB input reports displaced when the host stops reading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sensor_queue_drops: Option<u64>,
    pub protected_devices: Vec<String>,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct UsbQueueStats {
    pub depth: usize,
    pub peak_depth: usize,
    pub peak_wait_us: u64,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct AckStats {
    pub waits: u64,
    pub wait_p99_us: u64,
    pub wait_peak_us: u64,
    pub over_5_ms: u64,
    pub over_20_ms: u64,
    pub over_50_ms: u64,
    pub over_100_ms: u64,
    pub release_timeouts: u64,
    pub protocol: u32,
    pub driver_version: [u16; 3],
    pub release_protected: bool,
}

/// Only a confirmed neutral report and a fresh physical snapshot can clear this.
#[derive(Clone, Copy, Debug)]
pub struct OutputInterruption(pub &'static str);
impl std::fmt::Display for OutputInterruption {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}
impl std::error::Error for OutputInterruption {}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct OutputStats {
    /// Keyboard, then mouse. Waits exclude nonblocking stream readiness checks.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hid_ack: Option<std::sync::Arc<[AckStats; 2]>>,
    pub paced_motion: u64,
    pub trimmed_motion: u64,
    pub interruptions: u64,
    pub pad_submit_max_us: u64,
    pub pad_reports: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usb_queue: Option<UsbQueueStats>,
    pub queued: usize,
    pub coalesced_motion: u64,
    pub direct_motion_reports: u64,
    pub mouse_reports: u64,
    pub keyboard_reports: u64,
    pub wait_total_us: u64,
    pub wait_max_us: u64,
    pub queue_max_us: u64,
    /// HID-class acknowledgement observations, not game consumption timestamps.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hid_gamepad: Option<std::sync::Arc<HidGamepadStats>>,
}

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct HidGamepadStats {
    pub ack_available: bool,
    pub hid_identity: Option<[u16; 2]>,
    pub submitted_reports: u64,
    pub ack_observations: u64,
    pub max_submit_gap_us: u64,
    pub max_submit_call_us: u64,
    pub max_ack_gap_us: u64,
    pub max_pending_reports: u32,
    pub recent: Vec<HidGamepadSample>,
    /// Last non-neutral DS4 samples, retained when the user returns to Studio.
    pub last_motion: Vec<HidGamepadSample>,
    pub stalls: Vec<HidGamepadSample>,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct HidGamepadSample {
    pub elapsed_us: u64,
    pub submitted_seq: u32,
    pub acknowledged_seq: Option<u32>,
    pub pending_reports: Option<u32>,
    pub since_ack_progress_us: Option<u64>,
    pub ack_observation_gap_us: Option<u64>,
    pub submit_gap_us: u64,
    pub submit_call_us: u64,
    /// Actual DS4 bytes after encoding (0..255), not the engine's i16 axes.
    pub ds4_right_stick: Option<[u8; 2]>,
}

pub trait Sink {
    fn feedback(&mut self) -> Option<crate::feedback::FeedbackFrame> {
        None
    }
    fn gamepad_status(&self) -> Option<GamepadStatus> {
        None
    }
    /// Exact PnP roots created by this output session, including companions.
    fn protected_devices(&self) -> Vec<String> {
        Vec::new()
    }
    fn poll(&mut self) -> Result<()> {
        Ok(())
    }
    /// Cancel delayed output before releasing held state on stop/switch/reset.
    fn cancel_pending(&mut self) -> Result<()> {
        Ok(())
    }
    fn stats(&self) -> OutputStats {
        OutputStats::default()
    }
    /// Backends with their own delivery path report motion when written.
    fn mouse_trace(&self) -> Option<Vec<MouseTracePoint>> {
        None
    }
    /// Only keyboard/mouse writers publish delivered buttons and wheel ticks.
    fn key_mouse_preview(&self) -> KeyMousePreview {
        KeyMousePreview::default()
    }
    fn button(&mut self, name: &str, down: bool) -> Result<()>;
    fn mouse(&mut self, dx: i32, dy: i32) -> Result<()>;
    fn idle_mouse(&mut self) -> Result<()> {
        Ok(())
    }
    fn gamepad(&mut self, pad: PadState) -> Result<()>;
    /// Stage sensor fields on the pad. The next gamepad report submits them.
    fn stage_imu(&mut self, state: ImuState) -> Result<()> {
        anyhow::ensure!(state == ImuState::Off, "Output sink does not support sensor passthrough");
        Ok(())
    }
    fn retry_imu_clear(&mut self) -> Result<()> {
        Ok(())
    }
    fn idle_gamepad(&mut self) -> Result<()> {
        Ok(())
    }
    fn scroll(&mut self, _horizontal: i32, _vertical: i32) -> Result<()> {
        bail!("This output sink does not support scrolling")
    }
}
impl<T: Sink + ?Sized> Sink for Box<T> {
    fn feedback(&mut self) -> Option<crate::feedback::FeedbackFrame> {
        (**self).feedback()
    }
    fn gamepad_status(&self) -> Option<GamepadStatus> {
        (**self).gamepad_status()
    }
    fn protected_devices(&self) -> Vec<String> {
        (**self).protected_devices()
    }
    fn poll(&mut self) -> Result<()> {
        (**self).poll()
    }
    fn cancel_pending(&mut self) -> Result<()> {
        (**self).cancel_pending()
    }
    fn stats(&self) -> OutputStats {
        (**self).stats()
    }
    fn mouse_trace(&self) -> Option<Vec<MouseTracePoint>> {
        (**self).mouse_trace()
    }
    fn key_mouse_preview(&self) -> KeyMousePreview {
        (**self).key_mouse_preview()
    }
    fn scroll(&mut self, horizontal: i32, vertical: i32) -> Result<()> {
        (**self).scroll(horizontal, vertical)
    }
    fn button(&mut self, name: &str, down: bool) -> Result<()> {
        (**self).button(name, down)
    }
    fn mouse(&mut self, dx: i32, dy: i32) -> Result<()> {
        (**self).mouse(dx, dy)
    }
    fn idle_mouse(&mut self) -> Result<()> {
        (**self).idle_mouse()
    }
    fn gamepad(&mut self, pad: PadState) -> Result<()> {
        (**self).gamepad(pad)
    }
    fn stage_imu(&mut self, state: ImuState) -> Result<()> {
        (**self).stage_imu(state)
    }
    fn retry_imu_clear(&mut self) -> Result<()> {
        (**self).retry_imu_clear()
    }
    fn idle_gamepad(&mut self) -> Result<()> {
        (**self).idle_gamepad()
    }
}

#[derive(Default)]
pub struct ObserveSink;
impl Sink for ObserveSink {
    fn stage_imu(&mut self, _: ImuState) -> Result<()> {
        Ok(())
    }
    fn scroll(&mut self, _: i32, _: i32) -> Result<()> {
        Ok(())
    }
    fn button(&mut self, _: &str, _: bool) -> Result<()> {
        Ok(())
    }
    fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
        Ok(())
    }
    fn gamepad(&mut self, _: PadState) -> Result<()> {
        Ok(())
    }
}

pub type PadObserver = Box<dyn FnMut(PadState) + Send>;

/// Aggregate desired key state avoids releasing a key while another binding
/// still holds it. Mouse residuals preserve sub-count motion in both directions.
pub struct Dispatcher<S: Sink> {
    sink: S,
    held: BTreeSet<String>,
    mouse_pending: [f64; 2],
    scheduled: bool,
    pending_pad: Option<PadState>,
    pad: Option<PadState>,
    imu: ImuState,
    pad_uncertain: bool,
    mouse_trace: Option<MouseTrace>,
    preview_generation: u64,
    key_mouse_used: bool,
    pad_trace: PadTrace,
    record_pad_trace: bool,
    pad_observer: Option<PadObserver>,
    button_trace: Option<button_trace::ButtonTrace>,
    pub mouse_counts: [i64; 2],
    pub button_edges: u64,
    pub pad_reports: u64,
    pad_submit_max_us: u64,
}
impl<S: Sink> Dispatcher<S> {
    pub fn retry_imu_clear(&mut self) -> Result<()> {
        self.sink.retry_imu_clear()
    }

    pub fn feedback(&mut self) -> Option<crate::feedback::FeedbackFrame> {
        self.sink.feedback()
    }
    pub fn gamepad_status(&self) -> Option<GamepadStatus> {
        self.sink.gamepad_status()
    }
    pub fn protected_devices(&self) -> Vec<String> {
        self.sink.protected_devices()
    }
    pub fn new(sink: S) -> Self {
        let mouse_trace = sink.mouse_trace().is_none().then(MouseTrace::default);
        Self {
            sink,
            held: BTreeSet::new(),
            mouse_pending: [0.0; 2],
            scheduled: false,
            pending_pad: None,
            pad: None,
            imu: ImuState::Off,
            pad_uncertain: false,
            mouse_trace,
            preview_generation: 0,
            key_mouse_used: false,
            pad_trace: PadTrace::default(),
            record_pad_trace: true,
            pad_observer: None,
            button_trace: None,
            mouse_counts: [0; 2],
            button_edges: 0,
            pad_reports: 0,
            pad_submit_max_us: 0,
        }
    }
    pub fn with_scheduled_output(mut self) -> Self {
        self.scheduled = true;
        self
    }
    // Between scheduled flushes, only relative motion and the newest analog
    // values can be staged. All edges, IMU samples and retries use apply().
    pub fn stage_continuous(&mut self, frame: &Frame) -> Result<bool> {
        if !self.scheduled
            || self.pad_uncertain
            || self.imu != frame.imu
            || frame.scroll != [0; 2]
            || self.held != frame.held
            || has_pad_edge(self.pad, frame.pad)
        {
            return Ok(false);
        }
        self.accumulate_motion(frame.mouse_delta)?;
        self.pending_pad = frame.pad;
        Ok(true)
    }
    fn accumulate_motion(&mut self, delta: [f64; 2]) -> Result<()> {
        let mut pending = self.mouse_pending;
        for (value, step) in pending.iter_mut().zip(delta) {
            *value += step;
            if !value.is_finite() || value.abs() > 1_000_000.0 {
                bail!("Invalid/oversized mouse displacement; stopping output");
            }
        }
        self.mouse_pending = pending;
        Ok(())
    }
    pub fn apply(&mut self, frame: &Frame) -> Result<()> {
        self.sink.poll()?;
        if frame.scroll.iter().any(|v| v.unsigned_abs() > 1024) {
            bail!("Oversized scroll output");
        }
        // Drain motion from before the edge while the old modifiers/buttons
        // still apply. Discrete inputs do not wait for the next motion tick.
        if self.scheduled && (self.held != frame.held || frame.scroll != [0; 2]) {
            self.mouse_pending = self.send_mouse(self.mouse_pending)?;
        }
        if self.held != frame.held {
            self.key_mouse_used = true;
            let released = self.held.difference(&frame.held).cloned().collect();
            for key in crate::bindings::button_order(&released, false) {
                self.sink.button(&key, false)?;
                self.held.remove(&key);
                self.button_edges += 1;
            }
            let pressed = frame.held.difference(&self.held).cloned().collect();
            for key in crate::bindings::button_order(&pressed, true) {
                // Track before calling the OS so an error still triggers a cleanup attempt.
                self.held.insert(key.clone());
                self.sink.button(&key, true)?;
                self.button_edges += 1;
            }
        }
        if frame.scroll != [0; 2] {
            self.key_mouse_used = true;
            self.sink.scroll(frame.scroll[0], frame.scroll[1])?;
        }
        self.accumulate_motion(frame.mouse_delta)?;
        if !self.scheduled {
            self.mouse_pending = self.send_mouse(self.mouse_pending)?;
        }
        self.pending_pad = frame.pad;
        // Sensor reports are tied to individual gyro events. Do not replace
        // them with the latest sample at a scheduled analog output slot.
        if self.imu != frame.imu {
            self.pad_uncertain = true;
            self.sink.stage_imu(frame.imu)?;
            self.flush_pad()?;
            self.imu = frame.imu;
            return Ok(());
        }
        // Keep short button taps and trigger edges even if they begin and end
        // between output slots. Only continuous analog state can be replaced.
        if !self.scheduled || has_pad_edge(self.pad, frame.pad) {
            self.flush_pad()?;
        }
        Ok(())
    }
    fn flush_pad(&mut self) -> Result<bool> {
        if self.pending_pad != self.pad || self.pad_uncertain {
            // A failed first report may already have reached the device.
            self.pad_uncertain = true;
            let start = Instant::now();
            self.sink.gamepad(self.pending_pad.unwrap_or_default())?;
            self.pad_submit_max_us = self.pad_submit_max_us.max(start.elapsed().as_micros() as u64);
            self.pad_uncertain = false;
            self.pad_reports += 1;
            self.record_pad_submission(
                self.pending_pad.map_or(0, |p| p.buttons),
                PadButtonSource::Submitted,
            );
            self.pad = self.pending_pad;
            if let Some(pad) = self.pad {
                if let Some(observe) = &mut self.pad_observer { observe(pad); }
                if self.record_pad_trace { self.pad_trace.record(pad); }
            }
            return Ok(true);
        }
        Ok(false)
    }
    pub fn flush_output(&mut self) -> Result<()> {
        if self.mouse_pending.iter().all(|value| value.abs() < 1.0) {
            self.sink.idle_mouse()?;
        } else {
            self.mouse_pending = self.send_mouse(self.mouse_pending)?;
        }
        if !self.flush_pad()? {
            self.sink.idle_gamepad()?;
            if let Some(pad) = self.pad {
                if self.record_pad_trace { self.pad_trace.record(pad); }
            }
        }
        Ok(())
    }
    fn send_mouse(&mut self, mut pending: [f64; 2]) -> Result<[f64; 2]> {
        let count = pending.map(|value| value.trunc() as i32);
        if count != [0; 2] {
            self.key_mouse_used = true;
            self.sink.mouse(count[0], count[1])?;
            if let Some(trace) = &mut self.mouse_trace {
                trace.record(count, Instant::now());
            }
            for (total, step) in self.mouse_counts.iter_mut().zip(count) {
                *total += i64::from(step);
            }
            for (value, step) in pending.iter_mut().zip(count) {
                *value -= f64::from(step);
            }
        }
        Ok(pending)
    }
    /// A profile handoff keeps held key state but discards unsent relative motion.
    pub fn discard_pending_motion(&mut self) {
        self.mouse_pending = [0.0; 2];
    }
    pub fn reset(&mut self) -> Result<()> {
        self.preview_generation = self.preview_generation.wrapping_add(1);
        self.key_mouse_used = false;
        self.pad_trace.clear();
        self.pending_pad = self.pad.map(|_| PadState::default());
        if let Some(trace) = &mut self.mouse_trace {
            trace.clear();
        }
        let mut errors = vec![];
        if let Err(error) = self.sink.cancel_pending() {
            errors.push(error.to_string());
        }
        if self.imu != ImuState::Off || self.pad_uncertain {
            self.pad_uncertain = true;
            match self.sink.stage_imu(ImuState::Off) {
                Ok(()) => self.imu = ImuState::Off,
                Err(error) => errors.push(error.to_string()),
            }
        }
        for key in crate::bindings::button_order(&self.held, false) {
            match self.sink.button(&key, false) {
                Ok(()) => {
                    self.held.remove(&key);
                    self.button_edges += 1;
                }
                Err(error) => errors.push(error.to_string()),
            }
        }
        if self.pad_uncertain || self.pad.is_some_and(|pad| pad != PadState::default()) {
            match self.sink.gamepad(PadState::default()) {
                Ok(()) => {
                    self.record_pad_submission(0, PadButtonSource::Reset);
                    self.pad = Some(PadState::default());
                    self.pending_pad = self.pad;
                    self.pad_uncertain = false;
                    self.pad_reports += 1;
                }
                Err(error) => {
                    self.pad_uncertain = true;
                    errors.push(error.to_string());
                }
            }
        }
        self.mouse_pending = [0.0; 2];
        if !errors.is_empty() {
            bail!("Output release failed: {}", errors.join("; "));
        }
        Ok(())
    }
    pub fn stats(&self) -> OutputStats {
        let mut stats = self.sink.stats();
        stats.pad_reports = self.pad_reports;
        stats.pad_submit_max_us = self.pad_submit_max_us;
        stats
    }
    /// A precision trace sees the last successful state and each subsequent
    /// submission, before the optional, time-bucketed UI preview.
    pub fn observe_pad(&mut self, mut observer: Option<PadObserver>) {
        if let (Some(pad), Some(observe)) = (self.pad, &mut observer) {
            observe(pad);
        }
        self.pad_observer = observer;
    }
    pub fn set_pad_trace(&mut self, enabled: bool) {
        if self.record_pad_trace && !enabled {
            self.pad_trace.clear();
        }
        self.record_pad_trace = enabled;
    }
    pub fn preview(&self) -> OutputPreview {
        // A pad-only session has never issued a keyboard or mouse report.
        // Avoid locking the HID keyboard/mouse sender to read empty traces.
        let (mouse, key_mouse) = if self.key_mouse_used || !self.scheduled || self.record_pad_trace {
            let mouse = self.mouse_trace.as_ref()
                .map(MouseTrace::points)
                .or_else(|| self.sink.mouse_trace())
                .unwrap_or_default();
            (mouse, self.sink.key_mouse_preview())
        } else {
            Default::default()
        };
        OutputPreview {
            generation: self.preview_generation,
            mouse,
            key_mouse,
            pad: self.pad,
            pad_trace: self.pad_trace.points(),
            pad_time_ms: self.pad_trace.time_ms(),
            sample_ms: preview::SAMPLE_MS,
        }
    }
}
pub fn has_pad_edge(previous: Option<PadState>, next: Option<PadState>) -> bool {
    let Some(next) = next else {
        return previous.is_some();
    };
    let previous = previous.unwrap_or_default();
    previous.buttons != next.buttons
        || previous.touchpad_click != next.touchpad_click
        || previous.mic_mute != next.mic_mute
        || previous.touches != next.touches
        || previous.left_trigger_pressed != next.left_trigger_pressed
        || previous.right_trigger_pressed != next.right_trigger_pressed
        || (previous.left_trigger == 0) != (next.left_trigger == 0)
        || (previous.right_trigger == 0) != (next.right_trigger == 0)
}
impl<S: Sink> Drop for Dispatcher<S> {
    fn drop(&mut self) {
        let _ = self.reset();
    }
}

#[cfg(windows)]
pub static STOP_FUNCTION: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(12);

#[cfg(windows)]
pub fn emergency_stop() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_F12};
    let key = STOP_FUNCTION.load(std::sync::atomic::Ordering::Relaxed);
    unsafe { GetAsyncKeyState(VK_F12 as i32) < 0 || (key != 12 && GetAsyncKeyState(0x6f + i32::from(key)) < 0) }
}
