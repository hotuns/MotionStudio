//! Return game-authored feedback to the selected physical Sony pad.
mod speaker_test;
use speaker_test::SpeakerTest;
use crate::feedback::AudioWarning;
use crate::sdl::{Device, InputOrigin};
use anyhow::{anyhow, ensure, Context, Result};
use flexinput_devices::devnode;
use std::{
    collections::VecDeque,
    ffi::c_void,
    ptr, slice,
    sync::{atomic::{AtomicU64, Ordering}, mpsc, Arc, Condvar, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

extern "C" {
    fn ms_controller_endpoint(
        container: *const u8, matches: extern "C" fn(*const u16, usize, *const u8) -> bool,
        mic: bool, set_mute: i32, set_level: i32, muted: *mut i32, level: *mut i32,
    ) -> i32;
    fn ms_speaker_open(
        container: *const u8,
        matches: extern "C" fn(*const u16, usize, *const u8) -> bool,
        front: bool,
        grips: bool,
        out: *mut *mut c_void,
    ) -> i32;
    fn ms_speaker_write(stream: *mut c_void, pcm: *const u8, frames: u32, gain: f32, used: *mut u32) -> i32;
    fn ms_speaker_reset(stream: *mut c_void) -> i32;
    fn ms_speaker_close(stream: *mut c_void);
}

extern "C" fn matches_endpoint(id: *const u16, len: usize, container: *const u8) -> bool {
    let id = String::from_utf16_lossy(unsafe { slice::from_raw_parts(id, len) });
    devnode::container_of_instance(&format!(r"SWD\MMDEVAPI\{id}"))
        .is_some_and(|value| value.as_slice() == unsafe { slice::from_raw_parts(container, 16) })
}

/// Target a single physical output. No motor, trigger, LED or mic update flags.
#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioOutput { Speaker, Headphones }

impl AudioOutput {
    pub fn report(self, percent: u8) -> Result<[u8; 47]> {
        ensure!(percent <= 100, "Invalid controller volume");
        let mut report = [0; 47];
        match self {
            Self::Speaker => {
                report[0] = 0x80 | 0x20;
                report[5] = percent;
                report[7] = 0x30;
            }
            Self::Headphones => {
                report[0] = 0x80 | 0x10;
                report[4] = ((u16::from(percent) * 127 + 50) / 100) as u8;
            }
        }
        Ok(report)
    }
}

#[test]
fn audio_output_selects_only_requested_channel_and_scales_percent() {
    for (target, flags, index, route, half, full) in [
        (AudioOutput::Speaker, 0xa0, 5, 0x30, 50, 100),
        (AudioOutput::Headphones, 0x90, 4, 0, 64, 127),
    ] {
        for (percent, expected) in [(0, 0), (50, half), (100, full)] {
            let mut frame = [0; 47];
            frame[0] = flags;
            frame[index] = expected;
            frame[7] = route;
            assert_eq!(target.report(percent).unwrap(), frame);
        }
        assert!(target.report(101).is_err());
    }
}

pub fn endpoint(device: &Device, mic: bool, mute: Option<bool>, volume: Option<u8>) -> Result<Option<(bool, i32)>> {
    ensure!(supports_triggers(device) && device.origin == InputOrigin::Physical, "Select a physical DualSense");
    ensure!(volume.unwrap_or_default() <= 100, "Invalid endpoint volume");
    let Some(container) = devnode::container_of_interface(&device.path) else { return Ok(None) };
    if container == [0; 16] { return Ok(None); }
    let (mut muted, mut level) = (0, 0);
    let hr = unsafe { ms_controller_endpoint(container.as_ptr(), matches_endpoint, mic,
        mute.map_or(-1, i32::from), volume.map_or(-1, i32::from), &mut muted, &mut level) };
    ensure!(hr >= 0, "DualSense audio endpoint unavailable ({hr:#x})");
    Ok((hr == 0).then_some((muted != 0, level)))
}

const MAX_BYTES: usize = 48 * 8 * 40;
#[derive(Default)]
struct Queue {
    metrics: crate::haptics::HapticStatus,
    last_write:Option<Instant>,
    active: bool,
    grip_gain: f32,
    reset: bool,
    closed: bool,
    bytes: usize,
    chunks: VecDeque<(Instant, Vec<u8>)>,
    error: Option<i32>,
    recovering: bool,
    in_call: Option<Instant>,
}
impl Queue {
    fn clear(&mut self) {
        self.chunks.clear();
        self.bytes = 0;
        self.reset = true;
    }
}
type Bus = Arc<(Mutex<Queue>, Condvar)>;
struct Speaker {
    bus: Bus,
    drops: Arc<AtomicU64>,
    worker: Option<JoinHandle<()>>,
}
struct Stream(*mut c_void);
// A stuck driver call cannot safely be killed. Keep its lease until WASAPI
// actually closes on its owner thread, even if the relay has given up waiting.
static USB_WORKER: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
pub fn audio_busy() -> bool { USB_WORKER.load(Ordering::Acquire) }
struct AudioLease;
impl Drop for AudioLease {
    fn drop(&mut self) {
        USB_WORKER.store(false, Ordering::Release);
        eprintln!("[ds-life] audio_closed");
    }
}
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe { ms_speaker_close(self.0) }
    }
}
// Only queue bookkeeping runs under the mutex. A slow WASAPI call must not
// delay sensor processing or the virtual USB callback.
fn render_stream(stream: &Stream, bus: &Bus) -> Option<i32> {
    let (lock, wake) = &**bus;
    let mut q = lock.lock().unwrap();
    let mut pending = None;
    let mut blocked = None;
    let mut previous_attempt: Option<Instant> = None;
    loop {
        if q.closed {
            return None;
        }
        if q.reset {
            blocked = None;
            q.reset = false;
            pending = None;
            q.in_call = Some(Instant::now());
            drop(q);
            let hr = unsafe { ms_speaker_reset(stream.0) };
            q = lock.lock().unwrap();
            q.in_call = None;
            if hr < 0 {
                return Some(hr);
            }
            continue;
        }
        if pending.is_none() {
            if let Some((at, bytes)) = q.chunks.pop_front() {
                q.bytes -= bytes.len();
                pending = Some((at, bytes, 0));
            } else {
                q = wake.wait(q).unwrap();
                continue;
            }
        }
        let (at, bytes, offset) = pending.take().unwrap();
        if at.elapsed() > Duration::from_millis(40) {
            q.metrics.dropped_frames+=((bytes.len()-offset)/8) as u64;
            continue;
        }
        let gain = q.grip_gain;
        q.in_call = Some(Instant::now());
        drop(q);
        let data = &bytes[offset..];
        let mut used = 0;
        let started=Instant::now();
        if previous_attempt.replace(started).is_some_and(|last| started.duration_since(last) > Duration::from_millis(100)) {
            blocked = None;
        }
        let hr = unsafe {
            ms_speaker_write(stream.0, data.as_ptr(), (data.len() / 8) as u32, gain, &mut used)
        };
        q = lock.lock().unwrap();
        q.in_call = None;
        if hr < 0 {
            return Some(hr);
        }
        // A driver can return S_OK with a full buffer indefinitely. Only
        // count continuous retries while live PCM is actually being supplied.
        if used == 0 {
            if blocked.get_or_insert(started).elapsed() >= Duration::from_millis(500) {
                eprintln!("[ds-life] audio_no_progress");
                return Some(0x800705B4u32 as i32); // HRESULT_FROM_WIN32(ERROR_TIMEOUT)
            }
        } else {
            blocked = None;
            let mut peak = [0f32; 2];
            let mut clipped = 0;
            drop(q);
            for frame in data[..used as usize * 8].chunks_exact(8) {
                for (side, idx) in [4, 6].into_iter().enumerate() {
                    let v =
                        (i16::from_le_bytes([frame[idx], frame[idx + 1]]) as f32).abs() / 32768.;
                    peak[side] = peak[side].max(v);
                    clipped += u64::from(v * gain > 1.);
                }
            }
            q = lock.lock().unwrap();
            q.metrics.input_peak = peak;
            q.metrics.output_peak = peak.map(|v| (v * gain).min(1.));
            q.metrics.clipped_samples += clipped;
            q.metrics.sent_packets += 1;
            q.metrics.max_write_us = q
                .metrics
                .max_write_us
                .max(started.elapsed().as_micros() as u64);
            if let Some(prev) = q.last_write.replace(started) {
                let dt = started.duration_since(prev).as_micros() as u64;
                if dt < 40_000 {
                    q.metrics.max_interval_us = q.metrics.max_interval_us.max(dt);
                }
            }
        }
        let next = offset + used as usize * 8;
        if next < bytes.len() {
            pending = Some((at, bytes, next));
            if used == 0 && !q.reset && !q.closed {
                q = wake.wait_timeout(q, Duration::from_millis(3)).unwrap().0;
            }
        }
    }
}
impl Speaker {
    fn open(path: &str, front: bool, grips: bool) -> Result<Self> {
        let container =
            devnode::container_of_interface(path).context("无法定位实体 DualSense USB 音频设备")?;
        let bus = Bus::default();
        let shared = bus.clone();
        let (ready, result) = mpsc::sync_channel(1);
        ensure!(!USB_WORKER.swap(true, Ordering::AcqRel), "Previous DualSense audio worker is still closing");
        let lease = AudioLease;
        let worker = thread::Builder::new()
            .name("dualsense-speaker".into())
            .spawn(move || {
                let _lease = lease;
                for attempt in 0..=1 {
                    let start = Instant::now();
                    let mut raw = ptr::null_mut();
                    let hr = unsafe { ms_speaker_open(container.as_ptr(), matches_endpoint, front, grips, &mut raw) };
                    eprintln!("[ds-life] audio_open attempt={attempt} hr={hr:#010x} ms={}", start.elapsed().as_millis());
                    if hr < 0 {
                        if attempt == 0 { let _ = ready.send(hr); }
                        shared.0.lock().unwrap().error = Some(hr);
                        return;
                    }
                    let stream = Stream(raw);
                    if attempt == 0 && ready.send(hr).is_err() { return; }
                    {
                        let mut q = shared.0.lock().unwrap();
                        if q.closed { return; }
                        q.recovering = false;
                        q.in_call = None;
                    }
                    let Some(hr) = render_stream(&stream, &shared) else { return };
                    eprintln!("[ds-life] audio_error attempt={attempt} hr={hr:#010x}");
                    {
                        let mut q = shared.0.lock().unwrap();
                        q.clear();
                        if attempt != 0 || q.closed { q.error = Some(hr); return; }
                        q.recovering = true;
                        q.in_call = Some(Instant::now());
                    }
                    drop(stream);
                    let q = shared.0.lock().unwrap();
                    let (q, _) = shared.1.wait_timeout_while(q, Duration::from_millis(250), |q| !q.closed).unwrap();
                    if q.closed { return; }
                }
            })?;
        let hr = result.recv_timeout(Duration::from_millis(1500)).map_err(|error| {
            // A worker can win the send race immediately after recv_timeout.
            // Close the queue as well so it cannot end up waiting forever.
            bus.0.lock().unwrap().closed = true;
            bus.1.notify_one();
            eprintln!("[ds-life] audio_start_failed {error}");
            anyhow!("DualSense audio startup failed: {error}")
        })?;
        ensure!(hr >= 0, "DualSense USB audio endpoint unavailable ({hr:#010x})");
        Ok(Self {
            bus,
            drops: Default::default(),
            worker: Some(worker),
        })
    }
    fn sink(&self) -> flexinput_usbip::PcmSink {
        let shared = self.bus.clone();
        let drops = self.drops.clone();
        Box::new(move |pcm| {
            let (lock, wake) = &*shared;
            if pcm.is_empty() {
                lock.lock().unwrap().clear();
                wake.notify_one();
                return;
            }
            if pcm.len() % 8 != 0 || pcm.len() > MAX_BYTES {
                return;
            }
            let Ok(mut q) = lock.try_lock() else {
                drops.fetch_add((pcm.len() / 8) as u64, Ordering::Relaxed);
                return;
            };
            if !q.active || q.closed || q.recovering || q.error.is_some() {
                return;
            }
            while q.bytes + pcm.len() > MAX_BYTES {
                let (_, old) = q.chunks.pop_front().unwrap();
                q.bytes -= old.len();
                q.metrics.dropped_frames += (old.len() / 8) as u64;
            }
            q.bytes += pcm.len();
            q.metrics.received_frames += (pcm.len() / 8) as u64;
            q.chunks.push_back((Instant::now(), pcm.to_vec()));
            wake.notify_one();
        })
    }
    fn activate(&self, active: bool, gain: f32) -> Result<()> {
        let mut q = self.bus.0.lock().unwrap();
        ensure!(!q.in_call.is_some_and(|at| at.elapsed() > Duration::from_secs(2)), "DualSense audio call timed out");
        q.grip_gain = gain;
        if q.active != active {
            q.active = active;
            if !active {
                q.clear();
            }
            self.bus.1.notify_one();
        }
        if let Some(hr) = q.error {
            return Err(anyhow!("DualSense USB audio playback failed ({hr:#010x})"));
        }
        Ok(())
    }
}
impl Drop for Speaker {
    fn drop(&mut self) {
        let faulted = {
            let mut q = self.bus.0.lock().unwrap();
            q.closed = true;
            q.clear();
            q.error.is_some() || q.in_call.is_some_and(|at| at.elapsed() > Duration::from_secs(2))
        };
        self.bus.1.notify_one();
        if let Some(worker) = self.worker.take() {
            let start = Instant::now();
            while !worker.is_finished() {
                if faulted || start.elapsed() >= Duration::from_millis(250) {
                    eprintln!("[ds-life] audio_close_pending");
                    return;
                }
                thread::sleep(Duration::from_millis(2));
            }
            let _ = worker.join();
            eprintln!("[ds-life] audio_join ms={}", start.elapsed().as_millis());
        }
    }
}

// Keep refreshing sustained motors, but don't mirror the game's USB rate over BT.
const BT_REFRESH: Duration = Duration::from_millis(16);

fn grip_due(previous: [u8; 4], command: [u8; 4], bt_age: Option<Duration>) -> bool {
    command != previous || ((command[2] != 0 || command[3] != 0)
        && bt_age.map_or(true, |age| age >= BT_REFRESH))
}

#[test]
fn bluetooth_limits_only_identical_motor_refreshes() {
    let running = [3, 0, 64, 80];
    let recent = Some(Duration::ZERO);
    assert!(!grip_due(running, running, recent));
    assert!(grip_due(running, running, Some(BT_REFRESH)));
    assert!(grip_due(running, running, None)); // USB
    for next in [[0; 4], [3, 0, 0, 0], [3, 0, 65, 80], [3, 4, 64, 80]] {
        assert!(grip_due(running, next, recent));
    }
    assert!(!grip_due([0; 4], [0; 4], Some(BT_REFRESH)));
}

/// The SDL session owns the handle. Only data crosses from the relay.
pub struct Effect {
    pub report: [u8; 47],
    pub active: bool,
}

pub fn supports_triggers(device: &Device) -> bool {
    device.gamepad && device.origin != InputOrigin::Virtual
        && device.vendor == 0x054c && matches!(device.product, 0x0ce6 | 0x0df2)
}

impl Effect {
    fn set_trigger(report: &mut [u8; 47], side: usize, effect: [u8; 11]) {
        report[0] |= 4 << side;
        let offset = 10 + 11 * side;
        report[offset..offset + 11].copy_from_slice(&effect);
    }

    pub fn triggers(updates: crate::adaptive::Updates, active: bool) -> Self {
        let mut report = [0; 47];
        for (side, update) in updates.into_iter().enumerate() {
            if let Some(effect) = update {
                Self::set_trigger(&mut report, side, effect);
            }
        }
        Self { report, active }
    }


    /// Best-effort reset if the capture worker exits before the relay can stop.
    pub fn reset() -> Self {
        let mut report = [0; 47];
        report[0] = 0xa0 | 0x0c | 0x03; // speaker route, both triggers, zero motors
        report[10] = 0x05;
        report[21] = 0x05;
        Self { report, active: false }
    }
}

// A USB endpoint may expose stereo playback without the rear grip channels.
// A Bluetooth encoder failure can still leave the grip-only transport usable.
fn open_audio<T>(speaker: bool, grips: bool, bluetooth: bool,
    mut open: impl FnMut(bool, bool) -> Result<T>) -> (Option<T>, Option<AudioWarning>) {
    if !speaker && !grips { return (None, None); }
    let error = match open(speaker, grips) {
        Ok(stream) => return (Some(stream), None),
        Err(error) => error,
    };
    let mut warning = AudioWarning { speaker, grips, reason: format!("{error:#}") };
    if speaker && grips {
        if let Ok(stream) = open(!bluetooth, bluetooth) {
            warning.speaker = bluetooth;
            warning.grips = !bluetooth;
            return (Some(stream), Some(warning));
        }
    }
    (None, Some(warning))
}

pub struct Relay {
    last_bt_write: Option<Instant>,
    submit: Box<dyn Fn(Effect) -> Result<()>>,
    owned: [bool; 2],
    light_owned: bool,
    speaker: Option<Speaker>,
    bluetooth: bool,
    speaker_enabled: bool,
    pub grips_enabled: bool,
    pub warning: Option<AudioWarning>,
    grip: [u8; 4],
    speaker_test: Option<SpeakerTest>,
    speaker_routed: bool,
    pub bluetooth_audio: Option<crate::haptics::Session>,
    enhanced: bool,
}
impl Relay {
    pub fn open(device: &Device, front: bool, grips: bool, submit: impl Fn(Effect) -> Result<()> + 'static) -> Result<Self> {
        ensure!(
            supports_triggers(device),
            "此反馈功能需要选择实体 PS5 DualSense 手柄"
        );
        let ancestors = devnode::interface_instance_id(&device.path)
            .map(|id| devnode::ancestors(&id, 16))
            .unwrap_or_default();
        let usb = ancestors
            .iter()
            .any(|id| id.to_ascii_uppercase().starts_with(r"USB\VID_054C&"));
        let bluetooth = ancestors
            .iter()
            .any(|id| id.to_ascii_uppercase().starts_with(r"BTHENUM\"));
        ensure!(
            device.origin == InputOrigin::Physical || bluetooth,
            "此反馈功能需要选择实体 PS5 DualSense 手柄"
        );
        ensure!(usb || bluetooth, "无法识别所选 DualSense 的连接方式");
        let (speaker, bluetooth_audio, warning) = if bluetooth {
            let (bt, warning) = open_audio(front, grips, true, |s, g| crate::haptics::dualsense_bt::start(&device.path, s, g));
            (None, bt, warning)
        } else {
            let (usb, warning) = open_audio(front, grips, false, |s, g| Speaker::open(&device.path, s, g));
            (usb, None, warning)
        };
        let speaker_enabled = front && !warning.as_ref().is_some_and(|w| w.speaker);
        Ok(Self {
            submit: Box::new(submit),
            last_bt_write: None,
            owned: [false; 2],
            light_owned: false,
            speaker,
            bluetooth, speaker_enabled,
            grips_enabled: grips && !warning.as_ref().is_some_and(|w| w.grips),
            warning,
            grip: [0; 4],
            speaker_test: speaker_enabled.then(|| SpeakerTest::new(&device.path, bluetooth)).transpose()?,
            speaker_routed: false,
            bluetooth_audio,
            enhanced: false,
        })
    }
    pub fn audio_status(&self) -> Option<crate::haptics::HapticStatus> {
        if let Some(bt) = &self.bluetooth_audio { return Some(bt.bus.status()); }
        let q = self.speaker.as_ref()?.bus.0.lock().ok()?;
        let mut s = q.metrics.clone();
        s.callback_drops = self.speaker.as_ref()?.drops.load(Ordering::Relaxed);
        s.route = "USB PCM".into();
        s.state = if q.recovering { "recovering" } else if q.active { "streaming" } else { "paused" }.into();
        s.queued_ms = q.bytes / (48 * 8);
        s.mode_flags = [self.grip[0], self.grip[1]];
        if q.last_write
            .is_none_or(|at| at.elapsed() > Duration::from_millis(200))
        {
            s.input_peak = [0.; 2];
            s.output_peak = [0.; 2];
        }
        Some(s)
    }
    pub fn pcm_sink(&self) -> Option<flexinput_usbip::PcmSink> {
        self.bluetooth_audio.as_ref().map(|session| session.bus.pcm_sink())
            .or_else(|| self.speaker.as_ref().map(Speaker::sink))
    }
    fn disable_audio(&mut self, reason: String) {
        eprintln!("[ds-life] audio_disabled {reason}");
        // The virtual device retains a callback. Closing/suspending its queue
        // discards future PCM without detaching the gamepad or replaying it.
        self.speaker.take();
        self.bluetooth_audio.take();
        self.speaker_test.take();
        let previous = self.warning.take();
        self.warning = Some(AudioWarning {
            speaker: self.speaker_enabled || previous.as_ref().is_some_and(|w| w.speaker),
            grips: self.grips_enabled || previous.as_ref().is_some_and(|w| w.grips),
            reason,
        });
        self.speaker_enabled = false;
        self.grips_enabled = false;
    }

    pub fn rumble_levels(&self) -> [f32; 2] {
        if self.grip[0] & 1 == 0 && self.grip[1] == 0 { return [0.; 2]; }
        [self.grip[3], self.grip[2]].map(|level| f32::from(level) / 255.)
    }

    pub fn update(&mut self, active: bool, speaker_volume: u8, updates: [Option<[u8; 11]>; 2],
        grips: &[[u8; 4]], colour: Option<[f32; 3]>, tone: Option<bool>, gain: f32) -> Result<()> {
        if let Some(speaker) = &self.speaker {
            if let Err(error) = speaker.activate(active, gain) {
                self.disable_audio(format!("{error:#}"));
            }
        }
        if let Some(error) = self.bluetooth_audio.as_ref().and_then(|bt| bt.bus.status().error) {
            self.disable_audio(error);
        }
        if let Some(test) = &mut self.speaker_test {
            if let Err(error) = test.update(if active { tone } else { Some(false) }) {
                self.speaker_test.take();
                let warning = self.warning.get_or_insert_with(|| AudioWarning {
                    speaker: false, grips: false, reason: String::new(),
                });
                warning.reason = format!("{} {error:#}", warning.reason).trim().to_owned();
            }
        }
        // A live edit is sent directly on the SDL worker. Reapply the preference
        // on every new route, including resumes after a temporary suspension.
        let route_speaker = active && self.speaker_enabled;
        let mut report = if route_speaker != self.speaker_routed {
            let mut audio = AudioOutput::Speaker.report(if route_speaker { speaker_volume } else { 0 })?;
            if !route_speaker { audio[7] = 0; }
            audio
        } else { [0u8; 47] };
        let mut owned = self.owned;
        for (side, incoming) in updates.into_iter().enumerate() {
            let effect = if active {
                incoming
            } else if self.owned[side] {
                let mut off = [0; 11];
                off[0] = 0x05;
                Some(off)
            } else {
                None
            };
            if let Some(effect) = effect {
                Effect::set_trigger(&mut report, side, effect);
                owned[side] = !matches!(effect[0], 0 | 5);
            }
        }
        let colour = if active { colour } else { self.light_owned.then_some([0.; 3]) };
        if let Some(rgb) = colour {
            report[1] |= 4;
            report[44..47].copy_from_slice(&rgb.map(|v| (255. * v.clamp(0., 1.)).round() as u8));
        }
        let neutral = [[0; 4]];
        let commands = if active { grips } else { &neutral };
        let bt = self.bluetooth;
        let controls = report[0] != 0 || report[1] != 0 || (active && bt && !self.enhanced);
        // The control report already carries motor state. Fold only the final
        // BT command into it, preserving every earlier transition in order.
        let (separate, final_grip) = if bt && controls && !commands.is_empty() {
            (&commands[..commands.len() - 1], commands.last().copied())
        } else {
            (commands, None)
        };
        for &command in separate {
            if grip_due(self.grip, command, self.last_bt_write.map(|t| t.elapsed())) {
                self.send_effect([0; 47], command, active)?;
                self.grip = command;
                if bt { self.last_bt_write = Some(Instant::now()); }
            }
        }
        if controls {
            let command = final_grip.unwrap_or(self.grip);
            self.send_effect(report, command, active)?;
            self.grip = command;
            if bt { self.last_bt_write = Some(Instant::now()); }
            self.owned = owned;
            if colour.is_some() { self.light_owned = active; }
            self.speaker_routed = route_speaker;
            self.enhanced = true;
        }
        if !active {
            if let Some(grips) = &self.bluetooth_audio { grips.bus.suspend(); }
        }
        Ok(())
    }

    // SDL-generated LED or rumble writes could override the selected grip mode.
    // Send all native controls through the same effect writer.
    fn send_effect(&self, mut report: [u8; 47], grip: [u8; 4], active: bool) -> Result<()> {
        report[0] |= grip[0];
        report[38] |= grip[1];
        report[2..4].copy_from_slice(&grip[2..]);
        (self.submit)(Effect { report, active })
    }
}
impl Drop for Relay {
    fn drop(&mut self) {
        let _ = self.update(false, 0, [None; 2], &[], None, None, 0.);
    }
}

#[cfg(test)]
fn mock_relay(submit: impl Fn(Effect) -> Result<()> + 'static) -> Relay {
    Relay {
        submit: Box::new(submit), light_owned: false,
        last_bt_write: None, owned: [false; 2], speaker: None, grip: [0; 4],
        speaker_test: None, speaker_routed: false, bluetooth: false,
        speaker_enabled: true, grips_enabled: true, warning: None,
        bluetooth_audio: None, enhanced: false,
    }
}

#[test]
fn speaker_route_uses_saved_volume_on_start_and_resume() {
    use std::{cell::RefCell, rc::Rc};
    let reports = Rc::new(RefCell::new(Vec::new()));
    let sent = reports.clone();
    let mut relay = mock_relay(move |effect| { sent.borrow_mut().push(effect.report); Ok(()) });
    for level in [17, 0, 100] {
        relay.update(true, level, [None; 2], &[], None, None, 2.).unwrap();
        assert_eq!(reports.borrow_mut().pop().unwrap(), AudioOutput::Speaker.report(level).unwrap());
        relay.update(true, level, [None; 2], &[], None, None, 0.).unwrap();
        assert!(reports.borrow().is_empty());
        relay.update(false, level, [None; 2], &[], None, None, 0.).unwrap();
        let off = reports.borrow_mut().pop().unwrap();
        assert_eq!((off[0] & 0xa0, off[5], off[7]), (0xa0, 0, 0));
    }
}

#[test]
fn optional_audio_only_opens_requested_channels_and_retries_a_subset() {
    let (stream, warning) = open_audio::<()>(false, false, false, |_, _| panic!("unexpected audio"));
    assert!(stream.is_none() && warning.is_none());
    for bt in [false, true] {
        for pair in [(false, true), (true, false)] {
            let (stream, warning) = open_audio(pair.0, pair.1, bt, |s,g| Ok((s,g)));
            assert_eq!(stream, Some(pair));
            assert!(warning.is_none());
        }
        let (stream, warning) = open_audio(true, true, bt, |s,g| {
            ensure!(!(s && g), "dual stream unavailable");
            Ok((s,g))
        });
        assert_eq!(stream, Some((!bt, bt)));
        let warning = warning.unwrap();
        assert_eq!((warning.speaker, warning.grips), (bt, !bt));
        let (stream, warning) = open_audio::<()>(true, true, bt, |_,_| anyhow::bail!("offline"));
        assert!(stream.is_none() && warning.is_some_and(|w| w.speaker && w.grips));
    }
}

#[test]
fn usb_failure_releases_speaker_once_and_preserves_control_reports() {
    let (tx, rx) = mpsc::channel();
    let mut relay = mock_relay(move |effect| Ok(tx.send(effect.report)?));
    let bus = Bus::default();
    relay.speaker = Some(Speaker { bus: bus.clone(), drops: Default::default(), worker: None });
    relay.update(true, 40, [None;2], &[], None, None, 1.).unwrap();
    assert_eq!(rx.try_recv().unwrap()[5], 40);
    bus.0.lock().unwrap().error = Some(-1);
    let trigger = [1; 11];
    relay.update(true, 40, [Some(trigger),None], &[[3,0,9,10]], Some([1.,0.,0.]), None, 1.).unwrap();
    assert!(relay.warning.as_ref().is_some_and(|w| w.grips && w.speaker));
    assert!(!relay.grips_enabled && relay.pcm_sink().is_none());
    assert!(bus.0.lock().unwrap().closed);
    let motor = rx.try_recv().unwrap();
    assert_eq!(&motor[2..4], &[9,10]);
    let controls = rx.try_recv().unwrap();
    assert_eq!((controls[0] & 0xa0, controls[5], controls[7]), (0xa0,0,0));
    assert_eq!(&controls[10..21], &trigger);
    assert_eq!(&controls[44..], &[255,0,0]);
    relay.update(true, 40, [None;2], &[], None, Some(true), 1.).unwrap();
    assert!(rx.try_recv().is_err());
    relay.update(false, 0, [None;2], &[], None, None, 0.).unwrap();
    assert_eq!(&rx.try_recv().unwrap()[2..4], &[0,0]);
    let off = rx.try_recv().unwrap();
    assert_eq!((off[0] & 0xa0, off[10], off[1] & 4, off[44]), (0,5,4,0));
    relay.submit = Box::new(|_| anyhow::bail!("control write failed"));
    assert!(relay.update(true, 40, [None;2], &[[3,0,12,13]], None, None, 1.).is_err());
}
