//! The physical writer owns the FlexInput I/O clock. SDL runs on its own
//! owner, the runtime evaluates mappings, and only this thread calls the sink.
use super::{capture::PollDriver, IoClock};
use anyhow::{anyhow, Context, Result};
use motion_core::{
    engine::Frame,
    feedback::FeedbackFrame,
    output::{
        emergency_stop, has_pad_edge, Dispatcher, GamepadStatus, OutputPreview, OutputStats,
        OutputInterruption, PadButtonEdge, Sink,
    },
    timing::{
        io_schedule, EngineSync, EngineWait, HrWaiter, IoRates, WaitResult, MAX_EVENT_AGE_NS,
    },
};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};

type Local = Dispatcher<Box<dyn Sink>>;
type LiveOutput = Dispatcher<Box<dyn Sink + Send>>;
type Worker = JoinHandle<Option<Box<LiveOutput>>>;
pub(super) enum Output {
    Local(Local),
    Live(Writer),
}

enum Item {
    Frame(Frame),
    Edge(u8, bool, Option<u64>),
}

// Typed equivalent of the graph SinkBus. Absolute state may supersede only
// another continuous frame. Relative motion is banked exactly once. Button,
// contact, scroll and sensor changes are ordering barriers.
#[derive(Default)]
struct Bus {
    items: Vec<Item>,
    spare_held: std::collections::BTreeSet<String>,
    published: Option<Instant>,
}
impl Bus {
    fn merge_continuous(&mut self, frame: &Frame) -> bool {
        if let Some(Item::Frame(last)) = self.items.last_mut() {
            if last.held == frame.held
                && last.scroll == [0; 2]
                && frame.scroll == [0; 2]
                && last.imu == frame.imu
                && !has_pad_edge(last.pad, frame.pad)
            {
                last.pad = frame.pad;
                for (sum, delta) in last.mouse_delta.iter_mut().zip(frame.mouse_delta) {
                    *sum += delta;
                }
                return true;
            }
        }
        false
    }
    fn stage(&mut self, frame: &Frame) -> Result<()> {
        if self.merge_continuous(frame) {
            return Ok(());
        }
        if self.items.len() >= 4096 {
            self.items.clear();
            return Err(OutputInterruption("映射输出队列已满").into());
        }
        // The writer returns the previous buffer's key set along with its
        // vector. Steady holds need no new strings or tree allocations.
        let held = if self.spare_held == frame.held {
            std::mem::take(&mut self.spare_held)
        } else {
            frame.held.clone()
        };
        self.items.push(Item::Frame(Frame { held, ..*frame }));
        Ok(())
    }
    fn publish(&mut self, batch: &mut Bus) -> Result<()> {
        if batch.items.is_empty() {
            return Ok(());
        }
        if self.items.is_empty() {
            std::mem::swap(&mut self.items, &mut batch.items);
            std::mem::swap(&mut self.spare_held, &mut batch.spare_held);
        } else {
            for item in batch.items.drain(..) {
                match item {
                    Item::Frame(frame) if self.merge_continuous(&frame) => {
                        batch.spare_held = frame.held;
                    }
                    other => self.items.push(other),
                }
            }
        }
        if self.items.len() > 4096 {
            // Do not let the consumer see the invalid prefix after unlock.
            self.items.clear();
            self.published = None;
            return Err(OutputInterruption("映射输出队列已满").into());
        }
        // Later publications cannot make an older queued edge fresh again.
        self.published.get_or_insert_with(Instant::now);
        Ok(())
    }
}

struct Snapshot {
    gamepad: Option<GamepadStatus>,
    preview: OutputPreview,
    trace_revision: u64,
    traces: Arc<Vec<PadButtonEdge>>,
    stats: Arc<OutputStats>,
    mouse_counts: [i64; 2],
}

impl Snapshot {
    fn take(output: &Dispatcher<impl Sink>) -> Self {
        Self::refresh(output, None)
    }
    fn refresh(output: &Dispatcher<impl Sink>, previous: Option<&Self>) -> Self {
        let trace_revision = output.pad_button_revision();
        let traces = previous
            .filter(|old| old.trace_revision == trace_revision)
            .map_or_else(|| Arc::new(output.pad_button_edges()), |old| old.traces.clone());
        Self {
            gamepad: output.gamepad_status(),
            preview: output.preview(),
            trace_revision,
            traces,
            stats: previous.map_or_else(|| Arc::new(output.stats()), |old| old.stats.clone()),
            mouse_counts: output.mouse_counts,
        }
    }
}

pub(super) struct Flush {
    pub start: Instant,
    pub elapsed: Duration,
    pub target: Duration,
    pub after_snapshot: bool,
    pub wait: WaitResult,
    pub waited: Duration,
    pub handoff: Option<Duration>,
}

struct Shared {
    bus: Mutex<Bus>,
    snapshot: Mutex<Arc<Snapshot>>,
    pad_trace: AtomicBool,
    snapshot_cost: AtomicU64,
    feedback: Mutex<Option<FeedbackFrame>>,
    flushes: mpsc::SyncSender<Flush>,
    dropped_flushes: AtomicU64,
    stopping: AtomicBool,
    emergency: AtomicBool,
    // Nonzero latches neutral output until the mapper clears both queues.
    stalled_us: AtomicU64,
    failed: Mutex<Option<String>>,
    interruption: Mutex<Option<String>>,
}

enum Control {
    ObservePad(Option<motion_core::output::PadObserver>),
    Configure(IoRates, bool, PollDriver),
    Park,
    Reset,
    DiscardMotion,
}
type Request = (Control, mpsc::SyncSender<Result<()>>);

pub(super) struct Writer {
    shared: Arc<Shared>,
    pending: Bus,
    protected: Vec<String>,
    commands: mpsc::Sender<Request>,
    records: mpsc::Receiver<Flush>,
    join: Option<Worker>,
}

impl Writer {
    pub fn failure(&self) -> anyhow::Error {
        let reason = self.shared.failed.lock().unwrap();
        anyhow!("{}", reason.as_deref().unwrap_or("Output worker stopped"))
    }

    fn check(&self) -> Result<()> {
        if self.finished() { return Err(self.failure()); }
        Ok(())
    }

    pub fn finished(&self) -> bool {
        self.join.as_ref().is_none_or(JoinHandle::is_finished)
    }

    pub fn interruption(&self) -> Option<String> {
        self.shared.interruption.lock().unwrap().take()
    }

    pub fn restart(&mut self, sync: Arc<EngineSync>, rates: IoRates, display: bool, driver: PollDriver) -> Result<bool> {
        if !self.finished() || self.emergency() || self.shared.stopping.load(Ordering::Acquire) {
            return Ok(false);
        }
        // Ownership can cross this boundary only after a successful priority
        // release and join. A panic or a fatal sink error returns no dispatcher.
        let Some(output) = self.join.take().and_then(|j| j.join().ok().flatten()) else {
            return Ok(false);
        };
        if emergency_stop() { self.shared.emergency.store(true, Ordering::Release); return Ok(false); }
        self.pending = Bus::default();
        *self.shared.bus.lock().unwrap() = Bus::default();
        self.shared.feedback.lock().unwrap().take();
        self.shared.failed.lock().unwrap().take();
        self.shared.interruption.lock().unwrap().take();
        self.shared.stalled_us.store(1, Ordering::Release);
        let (tx, rx) = mpsc::channel();
        self.commands = tx;
        self.join = Some(spawn_worker(output, self.shared.clone(), sync, rx)?);
        self.command(Control::Configure(rates, display, driver))?;
        Ok(true)
    }

    fn command(&mut self, control: Control) -> Result<()> {
        self.check()?;
        let new_epoch = matches!(control, Control::Configure(..) | Control::Reset | Control::Park);
        let (tx, rx) = mpsc::sync_channel(1);
        self.commands
            .send((control, tx))
            .map_err(|_| self.failure())?;
        rx.recv_timeout(Duration::from_secs(2)).map_err(|e| match e {
            mpsc::RecvTimeoutError::Disconnected => self.failure(),
            mpsc::RecvTimeoutError::Timeout => anyhow!("Output worker timeout"),
        })??;
        if new_epoch {
            while self.records.try_recv().is_ok() {}
        }
        Ok(())
    }

    pub fn publish(&mut self) -> Result<()> {
        self.check()?;
        if self.pending.items.is_empty() {
            return Ok(());
        }
        self.shared.bus.lock().unwrap().publish(&mut self.pending)
    }

    fn snapshot(&self) -> Arc<Snapshot> {
        self.shared.snapshot.lock().unwrap().clone()
    }
    pub fn snapshot_cost(&self) -> u64 {
        self.shared.snapshot_cost.load(Ordering::Relaxed)
    }

    pub fn take_dropped_flushes(&self) -> u64 {
        self.shared.dropped_flushes.swap(0, Ordering::Relaxed)
    }

    pub fn take_flush(&self) -> Option<Flush> {
        self.records.try_recv().ok()
    }

    pub fn emergency(&self) -> bool {
        self.shared.emergency.load(Ordering::Acquire)
    }

    pub fn stalled_us(&self) -> u64 {
        self.shared.stalled_us.load(Ordering::Acquire)
    }
}
impl Drop for Writer {
    fn drop(&mut self) {
        self.shared.stopping.store(true, Ordering::Release);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Output {
    pub fn live(sink: Box<dyn Sink + Send>, trace: bool, sync: Arc<EngineSync>) -> Result<Self> {
        let protected = sink.protected_devices();
        let (tx, rx) = mpsc::channel();
        let (flushes, records) = mpsc::sync_channel(512);
        let mut output = Box::new(Dispatcher::new(sink).with_scheduled_output());
        if trace { output.enable_pad_button_trace(); }
        let shared = Arc::new(Shared {
            bus: Mutex::default(),
            snapshot: Mutex::new(Arc::new(Snapshot::take(&output))),
            pad_trace: AtomicBool::new(false),
            snapshot_cost: AtomicU64::new(0),
            feedback: Mutex::default(),
            flushes,
            dropped_flushes: AtomicU64::new(0),
            stopping: AtomicBool::new(false),
            emergency: AtomicBool::new(false),
            stalled_us: AtomicU64::new(0),
            failed: Mutex::default(),
            interruption: Mutex::default(),
        });
        let join = spawn_worker(output, shared.clone(), sync, rx)?;
        Ok(Self::Live(Writer {
            shared,
            pending: Bus::default(),
            protected,
            commands: tx,
            records,
            join: Some(join),
        }))
    }
    pub fn configure(&mut self, rates: IoRates, display: bool, driver: PollDriver) -> Result<()> {
        if let Self::Live(w) = self {
            w.command(Control::Configure(rates, display, driver))?;
        }
        Ok(())
    }
    pub fn stage_continuous(&mut self, frame: &Frame) -> Result<bool> {
        match self {
            Self::Local(d) => d.stage_continuous(frame),
            Self::Live(w) => {
                w.pending.stage(frame)?;
                Ok(true)
            }
        }
    }
    pub fn apply(&mut self, frame: &Frame) -> Result<()> {
        match self {
            Self::Local(d) => d.apply(frame),
            Self::Live(w) => w.pending.stage(frame),
        }
    }
    pub fn flush_output(&mut self) -> Result<()> {
        match self {
            Self::Local(d) => d.flush_output(),
            Self::Live(w) => w.publish(),
        }
    }
    pub fn retry_imu_clear(&mut self) -> Result<()> {
        match self {
            Self::Local(d) => d.retry_imu_clear(),
            Self::Live(w) => w.check(),
        }
    }
    pub fn park(&mut self) -> Result<()> {
        match self {
            Self::Local(d) => d.reset(),
            Self::Live(w) => {
                w.pending.items.clear();
                w.command(Control::Park)
            }
        }
    }

    pub fn reset(&mut self) -> Result<()> {
        match self {
            Self::Local(d) => d.reset(),
            Self::Live(w) => {
                w.pending.items.clear();
                w.command(Control::Reset)
            }
        }
    }
    pub fn discard_pending_motion(&mut self) -> Result<()> {
        match self {
            Self::Local(d) => d.discard_pending_motion(),
            Self::Live(w) => {
                for item in &mut w.pending.items {
                    if let Item::Frame(frame) = item {
                        frame.mouse_delta = [0.; 2];
                    }
                }
                w.command(Control::DiscardMotion)?;
            }
        }
        Ok(())
    }
    pub fn observe_pad(&mut self, observer: Option<motion_core::output::PadObserver>) -> Result<()> {
        if let Self::Live(w) = self {
            // Diagnostics never wait on an output deadline or a hardware call.
            let (tx, _) = mpsc::sync_channel(1);
            w.commands.send((Control::ObservePad(observer), tx))
                .map_err(|_| anyhow!("Output worker stopped"))?;
        }
        Ok(())
    }
    pub fn set_pad_trace(&mut self, enabled: bool) {
        match self {
            Self::Local(d) => d.set_pad_trace(enabled),
            Self::Live(w) => w.shared.pad_trace.store(enabled, Ordering::Relaxed),
        }
    }
    pub fn record_pad_input(&mut self, index: u8, down: bool, host_ns: Option<u64>) {
        match self {
            Self::Local(d) => d.record_pad_input(index, down, host_ns),
            Self::Live(w) => w.pending.items.push(Item::Edge(index, down, host_ns)),
        }
    }
    pub fn protected_devices(&self) -> Vec<String> {
        match self {
            Self::Local(d) => d.protected_devices(),
            Self::Live(w) => w.protected.clone(),
        }
    }
    pub fn feedback(&mut self) -> Option<FeedbackFrame> {
        match self {
            Self::Local(d) => d.feedback(),
            Self::Live(w) => w.shared.feedback.lock().unwrap().take(),
        }
    }
    pub fn gamepad_status(&self) -> Option<GamepadStatus> {
        match self {
            Self::Local(d) => d.gamepad_status(),
            Self::Live(w) => w.snapshot().gamepad.clone(),
        }
    }
    pub fn preview(&self) -> OutputPreview {
        match self {
            Self::Local(d) => d.preview(),
            Self::Live(w) => w.snapshot().preview.clone(),
        }
    }
    pub fn pad_button_edges(&self) -> Vec<PadButtonEdge> {
        match self {
            Self::Local(d) => d.pad_button_edges(),
            Self::Live(w) => w.snapshot().traces.as_ref().clone(),
        }
    }
    pub fn stats(&self) -> OutputStats {
        match self {
            Self::Local(d) => d.stats(),
            Self::Live(w) => w.snapshot().stats.as_ref().clone(),
        }
    }
    pub fn mouse_counts(&self) -> [i64; 2] {
        match self {
            Self::Local(d) => d.mouse_counts,
            Self::Live(w) => w.snapshot().mouse_counts,
        }
    }
}

struct Driven(PollDriver);
impl Drop for Driven {
    fn drop(&mut self) {
        self.0.set(false);
    }
}

// Only transient I/O submission failures may return the live dispatcher.
// Configuration, disconnect, ownership, validation and release errors are fatal.
fn transient_io(error: &anyhow::Error) -> bool {
    use std::io::ErrorKind::{Interrupted, TimedOut, WouldBlock};
    error.downcast_ref::<std::io::Error>().is_some_and(|e| matches!(e.kind(), Interrupted | TimedOut | WouldBlock))
}

fn restartable_submission(error: &anyhow::Error) -> bool {
    error.is::<SubmissionFailed>() && transient_io(error)
}

fn spawn_worker(
    mut output: Box<LiveOutput>, shared: Arc<Shared>, sync: Arc<EngineSync>, rx: mpsc::Receiver<Request>,
) -> Result<Worker> {
    Ok(std::thread::Builder::new().name("device-io".into()).spawn(move || {
        io_schedule::prepare_io_thread();
        if let Err(error) = run(&mut output, &shared, &sync, &rx) {
            let mut detail = format!("{error:#}");
            let eligible = restartable_submission(&error);
            let released = output.reset();
            if let Err(release) = &released {
                let reason = format!("{release:#}");
                if !detail.contains(&reason) { detail.push_str(&format!("；{reason}")); }
            }
            *shared.failed.lock().unwrap() = Some(detail);
            *shared.snapshot.lock().unwrap() = Arc::new(Snapshot::take(&output));
            sync.input_published();
            if eligible && released.is_ok() && !shared.emergency.load(Ordering::Acquire)
                && !shared.stopping.load(Ordering::Acquire) && !emergency_stop()
                && output.gamepad_status().is_none_or(|pad| pad.connected)
            {
                return Some(output);
            }
        }
        // Dispatcher::drop retries neutralization on every terminal exit.
        None
    })?)
}

#[derive(Debug)]
struct SubmissionFailed;
impl std::fmt::Display for SubmissionFailed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("输出提交失败")
    }
}

fn run(
    output: &mut LiveOutput,
    shared: &Shared,
    sync: &EngineSync,
    rx: &mpsc::Receiver<Request>,
) -> Result<()> {
    let mut driver = None;
    let mut parked = false;
    let mut clock = IoClock::new(Instant::now());
    let mut poll = Duration::from_millis(2);
    let mut engine_wait = EngineWait::default();
    let waiter = HrWaiter::new();
    let mut local = Bus::default();
    let mut last_snapshot = Instant::now();
    let mut after_snapshot = false;
    let mut last_stats = last_snapshot;
    let mut feedback_at = Instant::now();
    let mut last_publish = None;
    while !shared.stopping.load(Ordering::Acquire) {
        let command = if driver.is_none() {
            rx.recv_timeout(Duration::from_millis(if parked { 4 } else { 10 })).ok()
        } else {
            rx.try_recv().ok()
        };
        if let Some((command, reply)) = command {
            let result = match command {
                Control::ObservePad(observer) => {
                    output.observe_pad(observer);
                    Ok(())
                }
                Control::Configure(rates, display, capture) => {
                    drop(driver.take());
                    if parked {
                        *shared.feedback.lock().unwrap() = output.feedback();
                    }
                    parked = false;
                    clock.drive_input(rates, display);
                    poll = Duration::from_nanos(1_000_000_000 / u64::from(rates.polling_hz));
                    engine_wait = EngineWait::default();
                    capture.set(true);
                    driver = Some(Driven(capture));
                    Ok(())
                }
                Control::Park | Control::Reset => {
                    if matches!(command, Control::Park) {
                        drop(driver.take());
                        parked = true;
                    }
                    *shared.bus.lock().unwrap() = Bus::default();
                    last_publish = None;
                    // A stalled writer is already confirmed neutral and cannot
                    // submit again until this command discards the old bus.
                    let result = if shared.stalled_us.load(Ordering::Acquire) == 0 {
                        output.reset()
                    } else {
                        Ok(())
                    };
                    if result.is_ok() {
                        shared.interruption.lock().unwrap().take();
                        shared.stalled_us.store(0, Ordering::Release);
                    }
                    *shared.snapshot.lock().unwrap() = Arc::new(Snapshot::take(output));
                    shared.feedback.lock().unwrap().take();
                    result
                }
                Control::DiscardMotion => {
                    for item in &mut shared.bus.lock().unwrap().items {
                        if let Item::Frame(frame) = item {
                            frame.mouse_delta = [0.; 2];
                        }
                    }
                    output.discard_pending_motion();
                    Ok(())
                }
            };
            let _ = reply.send(result);
            continue;
        }
        if parked {
            // Keep the virtual device serviced independently of SDL. Drain
            // feedback here so effects can't pile up for the next source.
            output.flush_output()?;
            let _ = output.feedback();
            if last_snapshot.elapsed() >= Duration::from_millis(100) {
                *shared.snapshot.lock().unwrap() = Arc::new(Snapshot::take(output));
                last_snapshot = Instant::now();
            }
            continue;
        }
        let Some(driver) = &driver else { continue };
        let pass = clock.begin(Instant::now());
        if !pass.input_due && !pass.output_due {
            clock.finish_live(pass);
            continue;
        }
        // Poll + output due together: wake the mapper exactly once, after the
        // SDL owner publishes the poll. An output-only slot requests a tick.
        let frame = if pass.input_due {
            let next = sync.published_frame().wrapping_add(1);
            driver.0.request();
            next
        } else {
            sync.input_published()
        };
        if pass.output_due {
            let start_wait = Instant::now();
            // A late wake must not receive a whole additional wait budget.
            let mut interval = poll
                .min(pass.output_interval)
                .saturating_sub(start_wait.saturating_duration_since(pass.wake));
            if let Some(tick) = pass.display_tick {
                interval = interval.min(tick.saturating_duration_since(start_wait));
            }
            let waited_for = engine_wait.wait(sync, frame, interval, &waiter);
            let waited = start_wait.elapsed();
            if shared.stopping.load(Ordering::Acquire) {
                break;
            }
            // No queue lock is held while waiting or writing a report.
            std::mem::swap(&mut *shared.bus.lock().unwrap(), &mut local);
            let publication = local.published.take();
            let has_frame = local
                .items
                .iter()
                .any(|item| matches!(item, Item::Frame(_)));
            if emergency_stop() {
                shared.emergency.store(true, Ordering::Release);
            }
            if shared.emergency.load(Ordering::Acquire)
                || shared.stalled_us.load(Ordering::Acquire) != 0
            {
                if last_publish.take().is_some() {
                    output.reset()?;
                }
                local.items.clear();
            } else {
                if has_frame {
                    last_publish = publication;
                }
                let max_age = Duration::from_nanos(MAX_EVENT_AGE_NS);
                if let Some(age) = last_publish.map(|at: Instant| at.elapsed()).filter(|age| *age > max_age) {
                    // Never replay stale clicks or motion. Keep polling so a
                    // fresh physical baseline can resume the same session.
                    local.items.clear();
                    last_publish = None;
                    output.reset()?;
                    shared.stalled_us.store(age.as_micros() as u64, Ordering::Release);
                    sync.input_published();
                    clock.finish_live(pass);
                    continue;
                }
                clock.begin_flush(pass);
                let start = Instant::now();
                let submission = (|| -> Result<()> {
                    output.set_pad_trace(shared.pad_trace.load(Ordering::Relaxed));
                    for item in local.items.drain(..) {
                        match item {
                            Item::Edge(i, down, ns) => output.record_pad_input(i, down, ns),
                            Item::Frame(frame) => {
                                if !output.stage_continuous(&frame)? {
                                    output.apply(&frame)?;
                                }
                                local.spare_held = frame.held;
                            }
                        }
                    }
                    if last_publish.is_some() {
                        output.flush_output()?;
                        let elapsed = start.elapsed();
                        // Telemetry can be dropped under overload. The physical
                        // writer must never wait for its diagnostic consumer.
                        if shared.flushes.try_send(Flush {
                            start,
                            elapsed,
                            target: pass.output_interval,
                            after_snapshot: std::mem::take(&mut after_snapshot),
                            wait: waited_for,
                            waited,
                            handoff: publication
                                .filter(|_| has_frame)
                                .map(|t| start.saturating_duration_since(t)),
                        }).is_err() {
                            shared.dropped_flushes.fetch_add(1, Ordering::Relaxed);
                        }
                    } else {
                        output.retry_imu_clear()?;
                    }
                    Ok(())
                })();
                if let Err(error) = submission {
                    if let Some(cause) = error.downcast_ref::<OutputInterruption>() {
                        // Only transient pressure is recoverable in-place. Block
                        // stale publications until the mapper acknowledges reset.
                        last_publish = None;
                        local.items.clear();
                        let reason = cause.0;
                        output.reset().with_context(|| reason)?;
                        *shared.interruption.lock().unwrap() = Some(reason.to_owned());
                        *shared.snapshot.lock().unwrap() = Arc::new(Snapshot::take(output));
                        shared.stalled_us.store(start.elapsed().as_micros().max(1) as u64, Ordering::Release);
                        sync.input_published();
                        clock.finish_live(pass);
                        continue;
                    }
                    return Err(error.context(SubmissionFailed));
                }
            }
            if feedback_at.elapsed() >= Duration::from_millis(4) {
                feedback_at = Instant::now();
                // Keep incremental DualSense commands in the device until
                // the previous packet has been consumed by the relay.
                if shared.feedback.lock().unwrap().is_none() {
                    let frame = output.feedback();
                    *shared.feedback.lock().unwrap() = frame;
                }
            }
            if last_snapshot.elapsed() >= Duration::from_millis(33) {
                let began = Instant::now();
                let snapshot = if last_stats.elapsed() >= Duration::from_millis(950) {
                    last_stats = began;
                    Snapshot::take(output)
                } else {
                    let previous = shared.snapshot.lock().unwrap().clone();
                    Snapshot::refresh(output, Some(&previous))
                };
                let prior =
                    std::mem::replace(&mut *shared.snapshot.lock().unwrap(), Arc::new(snapshot));
                drop(prior);
                shared
                    .snapshot_cost
                    .fetch_max(began.elapsed().as_micros() as u64, Ordering::Relaxed);
                after_snapshot = true;
                last_snapshot = Instant::now();
            }
        }
        clock.finish_live(pass);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::engine::{ImuSample, ImuState, PadState};

    #[test]
    fn restart_requires_a_transient_submission_not_a_release_or_disconnect() {
        use std::io::{Error, ErrorKind};
        let timeout = || anyhow::Error::new(Error::from(ErrorKind::TimedOut));
        assert!(restartable_submission(&timeout().context(SubmissionFailed)));
        assert!(!restartable_submission(&timeout().context("release failed")));
        assert!(!restartable_submission(&anyhow::Error::new(Error::from(ErrorKind::BrokenPipe)).context(SubmissionFailed)));
        assert!(!restartable_submission(&anyhow!("invalid frame").context(SubmissionFailed)));
    }

    #[test]
    fn overfull_publication_cannot_expose_an_invalid_prefix() {
        let mut bus = Bus::default();
        let mut pending = Bus::default();
        for _ in 0..4096 { bus.items.push(Item::Edge(0, true, None)); }
        pending.items.push(Item::Edge(0, false, None));
        assert!(bus.publish(&mut pending).unwrap_err().is::<OutputInterruption>());
        assert!(bus.items.is_empty() && pending.items.is_empty());
        assert!(bus.published.is_none());
    }

    #[test]
    fn output_bus_banks_relative_motion_and_keeps_click_order() {
        let mut producer = Bus::default();
        let mut shared = Bus::default();
        for (x, buttons) in [(1, 0), (2, 0), (3, 1), (4, 0)] {
            producer
                .stage(&Frame {
                    mouse_delta: [0.25, -0.25],
                    pad: Some(PadState {
                        right_x: x,
                        buttons,
                        ..Default::default()
                    }),
                    ..Default::default()
                })
                .unwrap();
            shared.publish(&mut producer).unwrap();
        }
        let frames: Vec<_> = shared
            .items
            .iter()
            .map(|item| match item {
                Item::Frame(f) => (
                    f.pad.unwrap().right_x,
                    f.pad.unwrap().buttons,
                    f.mouse_delta,
                ),
                _ => unreachable!(),
            })
            .collect();
        assert_eq!(
            frames,
            [
                (2, 0, [0.5, -0.5]),
                (3, 1, [0.25, -0.25]),
                (4, 0, [0.25, -0.25])
            ]
        );
        assert!(producer.items.is_empty());
    }

    #[test]
    fn output_bus_preserves_individual_imu_reports_scroll_and_trigger_edges() {
        let mut bus = Bus::default();
        for timestamp_ns in [100, 200] {
            bus.stage(&Frame {
                imu: ImuState::Sample(ImuSample {
                    timestamp_ns,
                    gyro_dps: [1.; 3],
                    accel_g: [0.; 3],
                }),
                ..Default::default()
            })
            .unwrap();
        }
        for delta in [1, -1] {
            bus.stage(&Frame {
                scroll: [0, delta],
                ..Default::default()
            })
            .unwrap();
        }
        for right_trigger in [0, 50, 0] {
            bus.stage(&Frame {
                pad: Some(PadState {
                    right_trigger,
                    ..Default::default()
                }),
                ..Default::default()
            })
            .unwrap();
        }
        assert_eq!(bus.items.len(), 7);
    }
}
