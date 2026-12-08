//! Short, opt-in traces. No device queries, statistics or IPC serialization
//! on the mapping or output threads. A slow observer can only lose telemetry.
use super::{Capture, Event, GamepadTarget, Publisher, Runtime};
use anyhow::{ensure, Context, Result};
use motion_core::{
    engine::{axis_to_i16, PadState},
    hidmaestro::stick_readback::Readback,
    protocol::StickTrace,
};
use std::{
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc, Arc, OnceLock,
    },
    time::{Duration, Instant},
};

const WINDOW: Duration = Duration::from_secs(10);
const SEND_INTERVAL: Duration = Duration::from_millis(100);
type Sample = (usize, u32, [i16; 2]);

struct Shared {
    start: Instant,
    // Freeze the duration when stopped. Draining the queue can take longer.
    stop: OnceLock<(Duration, bool)>,
    dropped: AtomicU32,
}

struct Tap {
    shared: Arc<Shared>,
    tx: mpsc::SyncSender<Sample>,
    stage: usize,
    last: Option<[i16; 2]>,
}

impl Tap {
    fn push(&mut self, xy: [i16; 2], timestamp: Option<u32>) {
        if self.last == Some(xy) || self.shared.stop.get().is_some() {
            return;
        }
        self.last = Some(xy);
        let us = timestamp.unwrap_or_else(|| self.shared.start.elapsed().as_micros() as u32);
        if us < WINDOW.as_micros() as u32 && self.tx.try_send((self.stage, us, xy)).is_err() {
            self.shared.dropped.fetch_add(1, Ordering::Relaxed);
        }
    }
}

fn axes(pad: PadState, right: bool) -> [i16; 2] {
    if right {
        [pad.right_x, pad.right_y]
    } else {
        [pad.left_x, pad.left_y]
    }
}

pub(super) struct Session {
    pub id: u64,
    right: bool,
    host_ns: u64,
    raw: Tap,
    mapped: Tap,
}

impl Session {
    pub fn physical(&mut self, index: u8, values: &[f32], host_ns: u64) {
        let i = if self.right { 2 } else { 0 };
        if index as usize / 2 == i / 2 && host_ns >= self.host_ns {
            // Runtime stages adjacent same-report X/Y as one vector. Keep
            // the host FIFO timestamp, including equal stamps in a batch.
            let us = (host_ns - self.host_ns) / 1000;
            self.raw.push(
                [axis_to_i16(values[i]), axis_to_i16(values[i + 1])],
                Some(us.min(u32::MAX as u64) as u32),
            );
        }
    }

    pub fn mapped(&mut self, pad: Option<PadState>) {
        if let Some(pad) = pad {
            self.mapped.push(axes(pad, self.right), None);
        }
    }

    pub fn expired(&self) -> bool {
        self.raw.shared.start.elapsed() >= WINDOW
    }
}

impl Runtime {
    pub(super) fn start_precision(&mut self, id: u64, revision: u64, right: bool) -> Result<()> {
        ensure!(
            matches!(self.status.state.as_str(), "observing" | "running")
                && self.status.revision == revision
                && self.engine.is_some()
                && !self.status.ui_navigation
                && !self.output_paused(),
            "请在观察输入或正常映射时开始摇杆精度诊断。"
        );
        self.finish_precision(true);
        let config = self.config.as_ref().context("当前没有运行中的配置")?;
        ensure!(self.output.is_some(), "虚拟手柄未连接");
        let target = config.profile.virtual_gamepad;
        let trace = StickTrace {
            session: id,
            revision,
            right,
            target,
            io_rates: config.io_rates,
            display_sync: self.io_clock.status(),
            xinput_slot: self.status.stats.capture.xinput_slot,
            profile: config.profile.name.clone(),
            device: self
                .status
                .device
                .as_ref()
                .context("手柄已断开")?
                .name
                .clone(),
            emitting: self.status.emitting,
            elapsed_us: 0,
            duration_ms: WINDOW.as_millis() as u32,
            finished: false,
            interrupted: false,
            dropped: 0,
            readback_failed: false,
            masks: None,
            reads: 0,
            matches: 0,
            points: Default::default(),
        };
        let protected = self
            .output
            .as_ref()
            .map_or_else(Vec::new, super::Output::protected_devices);
        let (tx, rx) = mpsc::sync_channel(8192);
        let shared = Arc::new(Shared {
            start: Instant::now(),
            stop: OnceLock::new(),
            dropped: AtomicU32::new(0),
        });
        let tap = |stage| Tap {
            stage,
            shared: shared.clone(),
            tx: tx.clone(),
            last: None,
        };
        let host_ns = self.sdl.as_ref().map_or(0, Capture::now_ns);
        let mut session = Session {
            id,
            right,
            host_ns,
            raw: tap(0),
            mapped: tap(1),
        };
        session.physical(if right { 2 } else { 0 }, &self.status.axes, host_ns);
        session.mapped(self.engine.as_ref().and_then(|engine| engine.frame.pad));
        let publisher = self.publisher.clone();
        let collector = shared.clone();
        std::thread::Builder::new()
            .name("stick-precision".into())
            .spawn(move || collect(collector, rx, publisher, trace, protected))?;
        if self.status.emitting && target != GamepadTarget::None {
            let mut submitted = tap(2);
            let result = self
                .output
                .as_mut()
                .context("虚拟手柄未连接")?
                .observe_pad(Some(Box::new(move |pad| {
                    submitted.push(axes(pad, right), None)
                })));
            if let Err(err) = result {
                let _ = shared.stop.set((shared.start.elapsed(), true));
                return Err(err);
            }
        }
        self.precision = Some(session);
        Ok(())
    }

    pub(super) fn finish_precision(&mut self, interrupted: bool) {
        if let Some(session) = self.precision.take() {
            let shared = &session.raw.shared;
            let _ = shared.stop.set((shared.start.elapsed(), interrupted));
            if let Some(output) = &mut self.output {
                let _ = output.observe_pad(None);
            }
        }
    }
}

fn collect(
    shared: Arc<Shared>,
    rx: mpsc::Receiver<Sample>,
    publisher: Publisher,
    mut trace: StickTrace,
    protected: Vec<String>,
) {
    let xbox = trace.emitting && trace.target == GamepadTarget::Xbox360;
    let mut reader = if xbox {
        Readback::open(&protected)
    } else {
        None
    };
    trace.masks = reader.as_ref().and_then(|r| r.masks(trace.right));
    let mut last_read = None;
    let mut sent = Instant::now();
    let mut count = 0;
    loop {
        let mut latest = None;
        // Collapse only *read requests* if the writer outpaces the reader.
        // Already superseded positions cannot be reconstructed from GET_STATE.
        let first = rx.recv_timeout(Duration::from_millis(12));
        let disconnected = matches!(first, Err(mpsc::RecvTimeoutError::Disconnected));
        let mut received = false;
        for (stage, us, xy) in first.into_iter().chain(rx.try_iter()).take(512) {
            received = true;
            trace.points[stage].push((us, xy[0], xy[1]));
            count += 1;
            if stage == 2 {
                latest = Some(xy);
            }
        }
        let active = || shared.stop.get().is_none() && shared.start.elapsed() < WINDOW;
        if let (Some(expected), Some(device)) = (latest.filter(|_| active()), reader.as_ref()) {
            if let Some(xy) = device.read(trace.right) {
                let at = shared.start.elapsed();
                if at >= WINDOW || shared.stop.get().is_some() {
                    continue;
                }
                trace.reads += 1;
                // Conversion from normalized unsigned GIP can round by one.
                trace.matches += u32::from((0..2).all(|i| xy[i].abs_diff(expected[i]) <= 1));
                if last_read != Some(xy) {
                    last_read = Some(xy);
                    trace.points[3].push((at.as_micros() as u32, xy[0], xy[1]));
                    count += 1;
                }
            } else {
                reader = None;
            }
        }
        let stop = shared.stop.get();
        let elapsed = stop.map_or_else(|| shared.start.elapsed(), |s| s.0);
        // Drain queued samples before the final batch. The hard duration cap
        // also closes a trace if the UI disappears mid-measurement.
        let done = (stop.is_some() || elapsed >= WINDOW || disconnected) && !received;
        if done || count >= 4096 || sent.elapsed() >= SEND_INTERVAL {
            trace.finished = done;
            trace.interrupted = stop.map_or(disconnected, |s| s.1);
            trace.dropped = shared.dropped.load(Ordering::Relaxed);
            trace.elapsed_us = elapsed.min(WINDOW).as_micros() as u32;
            trace.readback_failed = xbox && reader.is_none();
            let points = std::mem::take(&mut trace.points);
            let packet = StickTrace {
                points,
                ..trace.clone()
            };
            let event = Event::StickTrace {
                trace: Box::new(packet),
            };
            if done {
                // Only this diagnostic worker can wait for final delivery.
                let _ = publisher.0.send(event);
                break;
            }
            if publisher.0.try_send(event).is_err() {
                shared.dropped.fetch_add(count, Ordering::Relaxed);
            }
            count = 0;
            sent = Instant::now();
        }
    }
}
