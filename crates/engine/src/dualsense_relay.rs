//! Return game-authored feedback to the selected physical Sony pad.
mod speaker_test;
use speaker_test::SpeakerTest;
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
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe { ms_speaker_close(self.0) }
    }
}
// Only queue bookkeeping runs under the mutex. A slow WASAPI call must not
// delay sensor processing or the virtual USB callback.
fn render_stream(stream: &Stream, bus: &Bus) {
    let (lock, wake) = &**bus;
    let mut q = lock.lock().unwrap();
    let mut pending = None;
    loop {
        if q.closed {
            return;
        }
        if q.reset {
            q.reset = false;
            pending = None;
            drop(q);
            let hr = unsafe { ms_speaker_reset(stream.0) };
            q = lock.lock().unwrap();
            if hr < 0 {
                q.error = Some(hr);
                return;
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
        drop(q);
        let data = &bytes[offset..];
        let mut used = 0;
        let started=Instant::now();
        let hr = unsafe {
            ms_speaker_write(stream.0, data.as_ptr(), (data.len() / 8) as u32, gain, &mut used)
        };
        q = lock.lock().unwrap();
        if hr < 0 {
            q.error = Some(hr);
            return;
        }
        if used > 0 {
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
        let worker = thread::Builder::new()
            .name("dualsense-speaker".into())
            .spawn(move || {
                let mut raw = ptr::null_mut();
                let hr = unsafe { ms_speaker_open(container.as_ptr(), matches_endpoint, front, grips, &mut raw) };
                if hr < 0 {
                    let _ = ready.send(hr);
                    return;
                }
                let stream = Stream(raw);
                if ready.send(hr).is_err() {
                    return;
                }
                render_stream(&stream, &shared);
            })?;
        let hr = result.recv()?;
        ensure!(hr >= 0, "未能打开所选 DualSense 的 USB 音频端点；原生握把触觉需要四声道 ({hr:#010x})");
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
            if !q.active || q.closed || q.error.is_some() {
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
        q.grip_gain = gain;
        if q.active != active {
            q.active = active;
            if !active {
                q.clear();
            }
            self.bus.1.notify_one();
        }
        if let Some(hr) = q.error {
            return Err(anyhow!("DualSense 扬声器播放失败 ({hr:#010x})"));
        }
        Ok(())
    }
}
impl Drop for Speaker {
    fn drop(&mut self) {
        self.bus.0.lock().unwrap().closed = true;
        self.bus.1.notify_one();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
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

impl Effect {
    /// Best-effort reset if the capture worker exits before the relay can stop.
    pub fn reset() -> Self {
        let mut report = [0; 47];
        report[0] = 0xa0 | 0x0c | 0x03; // speaker route, both triggers, zero motors
        report[10] = 0x05;
        report[21] = 0x05;
        Self { report, active: false }
    }
}

pub struct Relay {
    last_bt_write: Option<Instant>,
    submit: Box<dyn Fn(Effect) -> Result<()>>,
    owned: [bool; 2],
    speaker: Option<Speaker>,
    grip: [u8; 4],
    speaker_test: SpeakerTest,
    speaker_routed: bool,
    pub bluetooth_audio: Option<crate::haptics::Session>,
    enhanced: bool,
}
impl Relay {
    pub fn open(device: &Device, submit: impl Fn(Effect) -> Result<()> + 'static) -> Result<Self> {
        ensure!(
            device.gamepad
                && device.origin != InputOrigin::Virtual
                && device.vendor == 0x054c
                && matches!(device.product, 0x0ce6 | 0x0df2),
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
        let speaker = (usb && !bluetooth).then(|| Speaker::open(&device.path, true, true)).transpose()?;
        let bluetooth_audio = bluetooth.then(|| crate::haptics::dualsense_bt::start(&device.path, true, true)).transpose()?;
        Ok(Self {
            submit: Box::new(submit),
            last_bt_write: None,
            owned: [false; 2],
            speaker,
            grip: [0; 4],
            speaker_test: SpeakerTest::new(&device.path, bluetooth)?,
            speaker_routed: false,
            bluetooth_audio,
            enhanced: false,
        })
    }
    pub fn usb_status(&self) -> Option<crate::haptics::HapticStatus> {
        let q = self.speaker.as_ref()?.bus.0.lock().ok()?;
        let mut s = q.metrics.clone();
        s.callback_drops = self.speaker.as_ref()?.drops.load(Ordering::Relaxed);
        s.route = "USB PCM".into();
        s.state = if q.active { "streaming" } else { "paused" }.into();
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
    // Forward grip mode bits independently. Only the controller selects the actuator mode.

    pub fn rumble_levels(&self) -> [f32; 2] {
        if self.grip[0] & 1 == 0 && self.grip[1] == 0 { return [0.; 2]; }
        [self.grip[3], self.grip[2]].map(|level| f32::from(level) / 255.)
    }

    pub fn update(&mut self, active: bool, updates: [Option<[u8; 11]>; 2],
        grips: &[[u8; 4]], colour: Option<[f32; 3]>, tone: Option<bool>, gain: f32) -> Result<()> {
        let mut report = [0u8; 47];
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
                report[0] |= 4 << side;
                let offset = 10 + 11 * side;
                report[offset..offset + 11].copy_from_slice(&effect);
                owned[side] = !matches!(effect[0], 0 | 5);
            }
        }
        let routed = active;
        if routed != self.speaker_routed {
            report[0] |= 0xa0; // speaker volume and audio routing only
            report[5] = if routed { 0x50 } else { 0 };
            report[7] = if routed { 0x30 } else { 0 };
        }
        if let Some(rgb) = colour.filter(|_| active) {
            report[1] |= 4;
            report[44..47].copy_from_slice(&rgb.map(|v| (255. * v.clamp(0., 1.)).round() as u8));
        }
        let neutral = [[0; 4]];
        let commands = if active { grips } else { &neutral };
        let bt = self.bluetooth_audio.is_some();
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
            self.speaker_routed = routed;
            self.enhanced = true;
        }
        self.speaker_test.update(if active { tone } else { Some(false) })?;
        if let Some(speaker) = &self.speaker {
            speaker.activate(active, gain)?;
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
        let _ = self.update(false, [None; 2], &[], None, None, 0.);
    }
}
