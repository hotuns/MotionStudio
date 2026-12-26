//! SDL handles and all device I/O live on FlexInput's input worker.
//! Only completed, timestamped polls cross into the mapping/output loop.
use anyhow::{anyhow, ensure, Context, Result};
use motion_core::{
    dualsense_relay::Effect,
    engine::InputEvent,
    feedback::FeedbackPlan,
    haptics::transport::Factory,
    sdl::{spawn_worker, Device, Sdl},
    timing::{io_schedule::IoSchedule, EngineSync, HrWaiter, MAX_EVENT_AGE_NS},
};
use smallvec::SmallVec;
use std::{
    collections::VecDeque,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex, TryLockError,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};

// FlexInput's own raw FIFO holds 4096 events. Also bound empty timer polls
// beyond the stale-input window (800 polls at 8 kHz in 100 ms).
const MAX_EVENTS: usize = 4096;
pub(super) const MAX_POLLS: usize = 1024;
// Only discovery and explicit setup wait for a device reply.
const SETUP_TIMEOUT: Duration = Duration::from_secs(10);
// Device callbacks and delayed hotplug checks still need SDL updates while
// the user is waiting for a controller. No mapping polls are published here.
const DISCOVERY_INTERVAL: Duration = Duration::from_millis(50);
pub(super) type Samples = SmallVec<[InputEvent; 8]>;
type Job = Box<dyn FnOnce(&mut Worker) -> Result<()> + Send>;

fn wait_while_idle<T>(
    jobs: &mpsc::Receiver<T>,
    discovery_interval: Option<Duration>,
    mut update: impl FnMut() -> Result<()>,
) -> Result<Option<T>> {
    let Some(interval) = discovery_interval else {
        // An already selected device was paused for setup or teardown.
        return Ok(jobs.recv().ok());
    };
    loop {
        match jobs.recv_timeout(interval) {
            Ok(job) => return Ok(Some(job)),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(None),
            Err(mpsc::RecvTimeoutError::Timeout) => update()?,
        }
    }
}

pub(super) struct Batch {
    pub native: super::native_xinput::Read,
    pub watermark: u64,
    pub completed: Instant,
    pub stages: [Duration; 3],
    pub events: Samples,
    pub baseline: Option<Vec<InputEvent>>,
    pub peak: usize,
    pub poll_peak: usize,
}

#[derive(Default)]
struct Queue {
    polls: VecDeque<Batch>,
    events: usize,
    error: Option<anyhow::Error>,
    overflow: Option<Overflow>,
}

#[derive(Default, Debug)]
pub(super) struct Overflow {
    pub events: usize,
    pub polls: usize,
    pub raw_loss: bool,
    pub peak_events: usize,
    pub peak_polls: usize,
}

impl Queue {
    // Fence a whole lost interval. Dropping just the oldest edge can leave a
    // binding held indefinitely. Only a mapper-requested snapshot reopens it.
    fn publish(&mut self, batch: Batch, excess: usize) -> bool {
        let events = batch.events.len() + excess;
        if let Some(lost) = &mut self.overflow {
            lost.events += events;
            lost.raw_loss |= excess != 0;
            lost.polls += 1;
            return false;
        }
        if excess == 0 && self.push(batch).is_ok() { return true; }
        self.overflow = Some(Overflow {
            events: self.events + events,
            polls: self.polls.len() + 1,
            raw_loss: excess != 0,
            peak_events: self.events.max(if excess == 0 { 0 } else { MAX_EVENTS }),
            peak_polls: self.polls.len(),
        });
        self.discard();
        false
    }

    fn push(&mut self, mut batch: Batch) -> Result<(), ()> {
        if self.events + batch.events.len() > MAX_EVENTS || self.polls.len() >= MAX_POLLS {
            return Err(());
        }
        self.events += batch.events.len();
        batch.peak = self.events;
        batch.poll_peak = self.polls.len() + 1;
        self.polls.push_back(batch);
        Ok(())
    }

    fn pop(&mut self) -> Option<Batch> {
        let batch = self.polls.pop_front()?;
        self.events -= batch.events.len();
        Some(batch)
    }

    fn discard(&mut self) {
        self.polls.clear();
        self.events = 0;
    }
}

// A delayed SDL call must neither stall output nor accumulate old motor
// commands. Preserve stop-before-start ordering and independent light updates.
#[derive(Default)]
struct Feedback {
    indicators: Option<(motion_core::controller_lights::Indicators, Option<[f32; 3]>)>,
    stop: bool,
    plan: Option<FeedbackPlan>,
    effects: SmallVec<[Effect; 2]>,
}

impl Feedback {
    fn merge(&mut self, plan: FeedbackPlan) {
        let pending = self.plan.get_or_insert_with(FeedbackPlan::default);
        if plan.clear_lightbar {
            pending.clear_lightbar = true;
            pending.lightbar = None;
        }
        pending.lightbar = plan.lightbar.or(pending.lightbar);
        pending.rumble = plan.rumble.or(pending.rumble);
    }
}

// During live output the native I/O schedule is the single polling clock.
// A late SDL owner coalesces wake requests, never the raw events it drains.
#[derive(Clone)]
pub(super) struct PollDriver {
    kick: Arc<EngineSync>,
    enabled: Arc<AtomicBool>,
}
impl PollDriver {
    pub fn set(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Release);
        self.request();
    }
    pub fn request(&self) { self.kick.input_published(); }
}

struct Shared {
    audio_gate: Arc<AtomicBool>,
    steam_feedback: AtomicBool,
    light_error: AtomicBool,
    power: Mutex<Option<motion_core::sdl::PowerInfo>>,
    driver: PollDriver,
    ready: Arc<EngineSync>,
    queue: Mutex<Queue>,
    feedback: Mutex<Feedback>,
    feedback_pending: AtomicBool,
    resync: AtomicBool,
    baseline_epoch: AtomicU64,
    overflowed: AtomicBool,
    connected: AtomicBool,
    pending: AtomicBool,
    failed: AtomicBool,
    stopping: AtomicBool,
}

impl Shared {
    fn new(ready: Arc<EngineSync>) -> Self {
        Self {
            ready,
            driver: PollDriver { kick: EngineSync::new(), enabled: Arc::new(AtomicBool::new(false)) },
            queue: Mutex::new(Queue {
                polls: VecDeque::with_capacity(MAX_POLLS),
                ..Default::default()
            }),
            audio_gate: Default::default(),
            steam_feedback: AtomicBool::new(false),
            light_error: AtomicBool::new(false),
            power: Mutex::default(),
            feedback: Mutex::default(),
            feedback_pending: AtomicBool::new(false),
            resync: AtomicBool::new(false),
            baseline_epoch: AtomicU64::new(0),
            overflowed: AtomicBool::new(false),
            connected: AtomicBool::new(false),
            pending: AtomicBool::new(false),
            failed: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
        }
    }

    fn disconnect(&self) {
        self.connected.store(false, Ordering::Release);
        self.ready.input_published();
    }

    fn pop(&self) -> Option<Batch> {
        // Never wait on the device thread, even if it was descheduled
        // between pushing a batch and releasing the queue lock.
        let mut queue = match self.queue.try_lock() {
            Ok(queue) => queue,
            Err(TryLockError::WouldBlock) => return None,
            Err(TryLockError::Poisoned(error)) => error.into_inner(),
        };
        let batch = queue.pop();
        self.pending
            .store(!queue.polls.is_empty(), Ordering::Release);
        batch
    }
}

struct Worker {
    drain_audio_until: Option<Instant>,
    bluetooth: bool,
    next_power: Instant,
    indicators: motion_core::controller_lights::Indicators,
    xinput: super::native_xinput::XInput,
    sdl: Sdl,
    shared: Arc<Shared>,
    interval: Option<Duration>,
    schedule: IoSchedule,
    native_active: bool,
}

impl Worker {
    fn start(&mut self, sensors: bool, gyro: bool, hz: u32) -> Result<Vec<InputEvent>> {
        self.interval = None;
        ensure!(!self.shared.audio_gate.load(Ordering::Acquire), "Bluetooth microphone did not stop. Reconnect the controller.");
        if let Some(until) = self.drain_audio_until.take() {
            std::thread::sleep(until.saturating_duration_since(Instant::now()));
        }
        let result = self.sdl.set_sensors(sensors, gyro);
        if !self.sdl.is_connected() {
            eprintln!("[ds-life] input_disconnected stage=sensors");
            self.shared.disconnect();
            return Ok(Vec::new());
        }
        result?;
        // A full start already has a neutral output boundary. Drain any
        // previous session's latched loss and use a subsequent fresh poll.
        for attempt in 0..2 {
            self.sdl.poll_events()?;
            let (lost, mut events) = self.sdl.drain_capture_batch()?;
            let removed = events.any(|event| matches!(event, InputEvent::Disconnected { .. }));
            drop(events);
            if removed || !self.sdl.is_connected() {
                eprintln!("[ds-life] input_disconnected stage=baseline removed_event={removed}");
                self.shared.disconnect();
                return Ok(Vec::new());
            }
            if lost == 0 { break; }
            ensure!(attempt == 0, "手柄输入事件积压，无法继续处理");
        }
        // One owner establishes the snapshot boundary before a new poll can
        // start. Old profile events cannot cross into the new session.
        let baseline = self.sdl.snapshot();
        self.xinput.seed(&baseline);
        let mut queue = self.shared.queue.lock().unwrap();
        queue.discard();
        queue.overflow = None;
        self.shared.overflowed.store(false, Ordering::Release);
        self.shared.resync.store(false, Ordering::Release);
        self.shared.pending.store(false, Ordering::Release);
        self.schedule = IoSchedule::new(Instant::now());
        self.interval = Some(Duration::from_nanos(1_000_000_000 / u64::from(hz)));
        Ok(baseline)
    }

    fn capture(&mut self) -> Result<()> {
        let epoch = self.shared.baseline_epoch.load(Ordering::Acquire);
        let fresh_baseline = self.shared.resync.load(Ordering::Acquire);
        if Instant::now() >= self.next_power {
            self.next_power = Instant::now() + Duration::from_secs(5);
            let power = self.sdl.power_info(self.bluetooth);
            *self.shared.power.lock().unwrap() = power;
        }
        let watermark = Sdl::now_ns();
        self.sdl.steam_feedback(self.shared.steam_feedback.load(Ordering::Acquire));
        let stages = self.sdl.poll_timed()?;
        let mut events = Samples::new();
        let (mut excess, captured) = self.sdl.drain_capture_batch()?;
        for event in captured {
            if matches!(event, InputEvent::Disconnected { .. }) {
                eprintln!("[ds-life] input_disconnected stage=poll removed_event=true");
                self.interval = None;
                self.shared.disconnect();
                return Ok(());
            }
            if events.len() < MAX_EVENTS {
                events.push(event);
            } else {
                // Keep draining to observe disconnects even in an oversized poll.
                excess += 1;
            }
        }
        if !self.sdl.is_connected() {
            eprintln!("[ds-life] input_disconnected stage=poll");
            self.interval = None;
            self.shared.disconnect();
            return Ok(());
        }
        // SDL 3.4 treats both 0x31 subtypes as pad state. During explicit mic
        // observation discard the entire mixed batch, including in-flight tail.
        if self.shared.audio_gate.load(Ordering::Acquire) {
            self.drain_audio_until = Some(Instant::now() + Duration::from_millis(60));
        }
        let isolated = self.drain_audio_until.is_some_and(|until| Instant::now() < until);
        if isolated {
            events.clear();
            excess = 0;
        }
        // Never recover from the poll that stalled. The next poll, including
        // its snapshot, must itself be fresh. No SDL call holds a queue lock.
        let timely = || Sdl::now_ns().saturating_sub(watermark) <= MAX_EVENT_AGE_NS;
        let baseline = (!isolated && fresh_baseline && excess == 0 && timely())
            .then(|| self.sdl.snapshot())
            .filter(|_| timely());
        let native = if let Some(seed) = &baseline {
            self.xinput.seed(seed);
            Default::default()
        } else {
            self.xinput.poll(&mut events, Sdl::now_ns)
        };
        let mut queue = self.shared.queue.lock().unwrap();
        if epoch != self.shared.baseline_epoch.load(Ordering::Acquire) {
            // The request crossed an in-flight SDL poll. Seed from the next one.
            return Ok(());
        }
        if baseline.is_some() {
            events.clear();
            self.shared.resync.store(false, Ordering::Release);
        }
        let accepted = queue.publish(Batch {
            native,
            watermark,
            completed: Instant::now(),
            stages,
            events,
            baseline,
            peak: 0,
            poll_peak: 0,
        }, excess);
        if !accepted {
            self.shared.overflowed.store(true, Ordering::Release);
        }
        self.shared.pending.store(accepted, Ordering::Release);
        drop(queue);
        self.shared.ready.input_published();
        Ok(())
    }

    fn feedback(&mut self) -> Result<()> {
        if self.shared.stopping.load(Ordering::Acquire)
            || !self.shared.connected.load(Ordering::Acquire)
        {
            return Ok(());
        }
        if !self.shared.feedback_pending.load(Ordering::Acquire) {
            return Ok(());
        }
        let pending = {
            let mut feedback = self.shared.feedback.lock().unwrap();
            self.shared.feedback_pending.store(false, Ordering::Release);
            std::mem::take(&mut *feedback)
        };
        for effect in pending.effects {
            self.sdl.send_dualsense_effect(&effect.report)?;
            self.native_active = effect.active;
        }
        if pending.stop {
            self.sdl.stop_feedback();
        }
        if let Some(plan) = pending.plan {
            self.sdl.feedback(&plan);
        }
        if let Some((next, restore)) = pending.indicators {
            let failed = self.shared.light_error.load(Ordering::Acquire);
            let releasing = next == Default::default();
            // Cosmetic writes must never terminate capture or fill the effect queue.
            if releasing || !failed {
                if let Some(mut report) = next.transition(self.indicators) {
                    if self.indicators.rgb.is_some() && next.rgb.is_none() {
                        if let Some(rgb) = restore {
                            report[44..].copy_from_slice(&rgb.map(|v| (255. * v.clamp(0., 1.)).round() as u8));
                        }
                    }
                    let ok = self.sdl.send_dualsense_effect(&report).is_ok();
                    if ok { self.indicators = next; }
                    self.shared.light_error.store(!ok, Ordering::Release);
                } else if releasing {
                    self.shared.light_error.store(false, Ordering::Release);
                }
            }
        }
        Ok(())
    }

    fn run(&mut self, jobs: mpsc::Receiver<Job>) -> Result<()> {
        let waiter = HrWaiter::new();
        #[cfg(windows)]
        let mut precise = motion_core::timing::display_clock::PreciseWait::default();
        let mut served = 0;
        while !self.shared.stopping.load(Ordering::Acquire) {
            if self.interval.is_none() {
                let discovery = (!self.sdl.has_selection()).then_some(DISCOVERY_INTERVAL);
                let Some(job) = wait_while_idle(&jobs, discovery, || self.sdl.poll_events())? else {
                    break;
                };
                job(self)?;
                continue;
            }
            while let Ok(job) = jobs.try_recv() {
                job(self)?;
            }
            let Some(interval) = self.interval else {
                continue;
            };
            let driver = &self.shared.driver;
            if driver.enabled.load(Ordering::Acquire) {
                let request = driver.kick.published_frame();
                if served == request {
                    driver.kick.wait_input(Duration::from_millis(5), &waiter);
                } else {
                    served = request;
                    self.capture()?;
                    self.feedback()?;
                }
                continue;
            }
            let now = Instant::now();
            // Reuse the native absolute-deadline and late-poll policy. Both
            // slots use the capture interval. No device output runs here.
            let pass = self
                .schedule
                .begin(now, interval, interval, None, Duration::ZERO);
            if pass.input_due {
                self.capture()?;
                self.feedback()?;
            }
            let wake = self.schedule.finish(pass, Instant::now(), None);
            // During observation no output worker drives the input clock. Use
            // the same calibrated wait for sub-250 µs polling periods.
            #[cfg(windows)]
            if interval < Duration::from_micros(250) {
                precise.until(wake, |d| waiter.wait(d));
                continue;
            }
            waiter.wait(wake.saturating_duration_since(Instant::now()));
        }
        Ok(())
    }
}

pub(super) struct Capture {
    jobs: Option<mpsc::Sender<Job>>,
    worker: Option<JoinHandle<()>>,
    closed: mpsc::Receiver<()>,
    shared: Arc<Shared>,
    pub current: smallvec::IntoIter<[InputEvent; 8]>,
    last_poll: Instant,
    #[cfg(test)]
    mock_clock: Option<u64>,
}

impl Capture {
    pub fn load(path: &Path, ready: Arc<EngineSync>) -> Result<Self> {
        let path = path.to_owned();
        let shared = Arc::new(Shared::new(ready));
        let owner = Arc::clone(&shared);
        let (init, result) = mpsc::sync_channel(1);
        let (exited, closed) = mpsc::channel();
        let (jobs, worker) = spawn_worker(
            "SDL",
            |_| {},
            move |jobs| {
                // Disconnect only after the worker and all its SDL handles drop.
                let _exited = exited;
                let sdl = match Sdl::load(&path) {
                    Ok(sdl) => sdl,
                    Err(error) => {
                        let _ = init.send(Err(error));
                        return;
                    }
                };
                let mut worker = Worker {
                    drain_audio_until: None,
                    bluetooth: false,
                    next_power: Instant::now(),
                    indicators: Default::default(),
                    sdl,
                    shared: owner.clone(),
                    interval: None,
                    schedule: IoSchedule::new(Instant::now()),
                    native_active: false,
                    xinput: Default::default(),
                };
                if init.send(Ok(())).is_err() {
                    return;
                }
                if let Err(error) = worker.run(jobs) {
                    owner.queue.lock().unwrap().error = Some(error);
                    owner.failed.store(true, Ordering::Release);
                    owner.ready.input_published();
                }
                if owner.connected.load(Ordering::Acquire) {
                    if let Some(report) = motion_core::controller_lights::Indicators::default().transition(worker.indicators) {
                        let _ = worker.sdl.send_dualsense_effect(&report);
                    }
                    if worker.native_active {
                        let _ = worker.sdl.send_dualsense_effect(&Effect::reset().report);
                    }
                    // Do not replay queued nonzero rumble after a fault or teardown.
                    let pending = std::mem::take(&mut *owner.feedback.lock().unwrap());
                    if pending.stop
                        || pending
                            .plan
                            .as_ref()
                            .is_some_and(|plan| plan.rumble.is_some())
                    {
                        worker.sdl.stop_feedback();
                    } else if pending.plan.is_some_and(|plan| plan.clear_lightbar) {
                        worker.sdl.feedback(&FeedbackPlan {
                            clear_lightbar: true,
                            ..Default::default()
                        });
                    }
                }
            },
        );
        let worker = worker.context("无法创建手柄采集线程")?;
        result
            .recv_timeout(SETUP_TIMEOUT)
            .context("手柄采集初始化超时或中断")??;
        Ok(Self {
            jobs: Some(jobs),
            worker: Some(worker),
            closed,
            shared,
            current: Samples::new().into_iter(),
            last_poll: Instant::now(),
            #[cfg(test)]
            mock_clock: None,
        })
    }

    // Request/reply is for discovery and explicit setup only. Live input,
    // feedback, output deadlines and F12 never wait for a worker reply.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Worker) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.post(move |worker| {
            let _ = tx.send(f(worker));
            Ok(())
        })?;
        rx.recv_timeout(SETUP_TIMEOUT)
            .context("手柄采集线程超时或已退出")?
    }

    fn post(&self, f: impl FnOnce(&mut Worker) -> Result<()> + Send + 'static) -> Result<()> {
        self.jobs
            .as_ref()
            .unwrap()
            .send(Box::new(f))
            .map_err(|_| anyhow!("手柄采集线程已退出"))
    }

    pub fn driver(&self) -> PollDriver { self.shared.driver.clone() }

    pub fn devices(&self) -> Result<Vec<Device>> {
        self.call(|worker| worker.sdl.devices())
    }

    pub fn audio_gate(&self) -> Arc<AtomicBool> { self.shared.audio_gate.clone() }
    pub fn power(&self) -> Option<motion_core::sdl::PowerInfo> {
        self.shared.power.lock().ok()?.clone()
    }
    pub fn select(&self, id: u32, path:String, gyro: bool, sensors: bool, mode:motion_core::sdl::FlydigiInput, steam_plugin:bool) -> Result<(Device, Option<Vec<u8>>)> {
        self.call(move |worker| {
            let device = worker.sdl.select_input(id, Some(&path), gyro, sensors, mode, steam_plugin)?;
            worker.indicators = Default::default();
            worker.shared.light_error.store(false, Ordering::Release);
            worker.shared.feedback.lock().unwrap().indicators = None;
            worker.bluetooth = Sdl::is_bluetooth(&device.path);
            worker.shared.audio_gate.store(false, Ordering::Release);
            worker.drain_audio_until = None;
            worker.next_power = Instant::now();
            *worker.shared.power.lock().unwrap() = None;
            worker.xinput = super::native_xinput::XInput::select(&device);
            worker.shared.connected.store(true, Ordering::Release);
            Ok((device, worker.sdl.native_uid()))
        })
    }

    pub fn pause(&mut self) -> Result<()> {
        self.current = Samples::new().into_iter();
        self.post(|worker| {
            worker.interval = None;
            worker.feedback()?;
            Ok(())
        })
    }

    pub fn start(&mut self, sensors: bool, gyro: bool, hz: u32) -> Result<Vec<InputEvent>> {
        let snapshot = self.call(move |worker| worker.start(sensors, gyro, hz))?;
        self.current = Samples::new().into_iter();
        self.last_poll = Instant::now();
        Ok(snapshot)
    }

    pub fn steam_feedback(&self, active:bool) {
        self.shared.steam_feedback.store(active,Ordering::Release);
    }

    pub fn configure_steam(&self, settings:Option<motion_core::touchpad::steam::Settings>, emit:bool) -> Result<()> {
        self.post(move |worker| {worker.sdl.configure_steam(settings,emit);Ok(())})
    }

    pub fn set_sensors(&self, enabled: bool, gyro: bool) -> Result<()> {
        self.post(move |worker| worker.sdl.set_sensors(enabled, gyro))
    }

    pub fn haptic_factory(&self, device: &Device) -> Result<Factory> {
        let device = device.clone();
        self.call(move |worker| {
            worker.feedback()?;
            worker.sdl.haptic_factory(&device)
        })
    }

    pub fn set_controller_audio(&self, report: [u8; 47]) -> Result<()> {
        self.call(move |worker| {
            // Drain an earlier route/resume before applying the user's newer level.
            worker.feedback()?;
            worker.sdl.send_dualsense_effect(&report)
        })
    }

    pub fn light_error(&self) -> bool {
        self.shared.light_error.load(Ordering::Acquire)
    }
    pub fn indicators(&self, next: motion_core::controller_lights::Indicators, restore: Option<[f32; 3]>) {
        self.shared.feedback.lock().unwrap().indicators = Some((next, restore));
        self.shared.feedback_pending.store(true, Ordering::Release);
    }
    pub fn feedback(&self, plan: FeedbackPlan) {
        let mut pending = self.shared.feedback.lock().unwrap();
        pending.merge(plan);
        self.shared.feedback_pending.store(true, Ordering::Release);
    }

    pub fn stop_feedback(&self) {
        let mut pending = self.shared.feedback.lock().unwrap();
        pending.stop = true;
        pending.plan = None;
        self.shared.feedback_pending.store(true, Ordering::Release);
    }

    pub fn effect_writer(&self) -> impl Fn(Effect) -> Result<()> + 'static {
        let shared = Arc::clone(&self.shared);
        move |effect| {
            let mut pending = shared.feedback.lock().unwrap();
            // Native reports are incremental. Preserve ordered trigger, grip
            // and speaker changes. A release supersedes unplayed active data.
            if !effect.active && pending.effects.iter().any(|e| e.active) {
                // A superseded report may itself have contained a trigger-off
                // transition. Reset both sides before applying the release.
                pending.effects.clear();
                pending.effects.push(Effect::reset());
            }
            ensure!(
                pending.effects.len() < 256,
                "DualSense 反馈队列积压，已停止输出"
            );
            pending.effects.push(effect);
            shared.feedback_pending.store(true, Ordering::Release);
            Ok(())
        }
    }

    pub fn now_ns(&self) -> u64 {
        #[cfg(test)]
        if let Some(now) = self.mock_clock {
            return now;
        }
        Sdl::now_ns()
    }

    pub fn is_connected(&self) -> bool {
        self.shared.connected.load(Ordering::Acquire)
    }

    pub fn pending(&self) -> bool {
        self.shared.pending.load(Ordering::Acquire)
    }

    pub fn check(&self) -> Result<()> {
        if self.shared.failed.load(Ordering::Acquire) {
            if let Some(error) = self.shared.queue.lock().unwrap().error.take() {
                return Err(error);
            }
        }
        ensure!(
            !self.worker.as_ref().is_some_and(JoinHandle::is_finished),
            "手柄采集线程意外退出"
        );
        Ok(())
    }

    pub fn next(&mut self) -> Option<Batch> {
        let mut batch = self.shared.pop()?;
        self.last_poll = batch.completed;
        self.current = std::mem::take(&mut batch.events).into_iter();
        Some(batch)
    }

    pub fn overdue(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.last_poll) > Duration::from_nanos(MAX_EVENT_AGE_NS)
    }

    pub fn overflowed(&self) -> bool {
        self.shared.overflowed.load(Ordering::Acquire)
    }

    pub fn request_baseline(&mut self) -> Option<Overflow> {
        self.current = Samples::new().into_iter();
        let mut queue = self.shared.queue.lock().unwrap();
        queue.discard();
        self.shared.pending.store(false, Ordering::Release);
        self.shared.resync.store(true, Ordering::Release);
        self.shared.baseline_epoch.fetch_add(1, Ordering::Release);
        self.shared.overflowed.store(false, Ordering::Release);
        queue.overflow.take()
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let Some(worker) = self.worker.take() else {
            return;
        };
        self.shared.stopping.store(true, Ordering::Release);
        self.jobs.take();
        // Bound teardown even if a driver is wedged. FlexInput retains its
        // exclusive SDL claim until the owner has actually released the DLL.
        if matches!(
            self.closed.recv_timeout(Duration::from_millis(100)),
            Err(mpsc::RecvTimeoutError::Disconnected)
        ) {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
impl Capture {
    // Deterministic producer with no controller, SDL DLL or OS input.
    pub(super) fn simulated(now: Instant) -> Self {
        let shared = Arc::new(Shared::new(EngineSync::new()));
        shared.connected.store(true, Ordering::Release);
        Self {
            jobs: None,
            worker: None,
            closed: mpsc::channel().1,
            shared,
            current: Samples::new().into_iter(),
            last_poll: now,
            mock_clock: Some(1),
        }
    }

    pub(super) fn take_effects(&self) -> SmallVec<[Effect; 2]> {
        std::mem::take(&mut self.shared.feedback.lock().unwrap().effects)
    }

    pub(super) fn simulate_poll(&self, events: &[InputEvent], baseline: Option<Vec<InputEvent>>) {
        let mut queue = self.shared.queue.lock().unwrap();
        if baseline.is_some() {
            assert!(self.shared.resync.load(Ordering::Acquire));
            self.shared.resync.store(false, Ordering::Release);
        }
        let accepted = queue.publish(Batch {
            native: Default::default(),
            watermark: self.now_ns(),
            completed: Instant::now(),
            stages: [Duration::ZERO; 3],
            events: events.iter().cloned().collect(),
            baseline,
            peak: 0,
            poll_peak: 0,
        }, 0);
        self.shared.overflowed.store(!accepted, Ordering::Release);
        self.shared.pending.store(accepted, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::timing::SampleTime;

    #[test]
    fn idle_discovery_processes_late_arrivals_without_a_mapping_clock() {
        let (send, jobs) = mpsc::channel();
        let mut updates = 0;
        let next = wait_while_idle(&jobs, Some(Duration::ZERO), || {
            updates += 1;
            if updates == 3 {
                send.send("select").unwrap();
            }
            Ok(())
        })
        .unwrap();
        assert_eq!(next, Some("select"));
        assert_eq!(updates, 3);

        send.send("resume").unwrap();
        assert_eq!(
            wait_while_idle(&jobs, None, || panic!("paused input")).unwrap(),
            Some("resume")
        );
        drop(send);
        assert_eq!(
            wait_while_idle(&jobs, Some(Duration::ZERO), || panic!("closed")).unwrap(),
            None
        );
    }

    fn batch(watermark: u64, events: Samples) -> Batch {
        Batch {
            native: Default::default(),
            watermark,
            completed: Instant::now(),
            stages: [Duration::ZERO; 3],
            events,
            baseline: None,
            peak: 0,
            poll_peak: 0,
        }
    }

    #[test]
    fn polls_keep_all_button_edges_both_gyro_clocks_and_empty_watermarks() {
        let mut queue = Queue::default();
        let time = SampleTime {
            host_ns: 200,
            sensor_ns: 140,
        };
        let button = |down| InputEvent::Button {
            time,
            index: 1,
            down,
        };
        let gyro = |stamp| InputEvent::Gyro {
            time: SampleTime {
                host_ns: 200,
                sensor_ns: stamp,
            },
            value: [0.1, 0.2, 0.3],
        };
        queue
            .push(batch(
                199,
                [
                    button(true),
                    gyro(141),
                    button(false),
                    gyro(142),
                    button(true),
                ]
                .into_iter()
                .collect(),
            ))
            .unwrap();
        queue.push(batch(201, Samples::new())).unwrap();
        let poll = queue.pop().unwrap();
        assert_eq!(poll.peak, 5);
        let mut events = poll.events.into_iter();
        for (down, stamp) in [(true, 141), (false, 142)] {
            assert!(
                matches!(events.next(), Some(InputEvent::Button { index: 1, down: value, .. }) if value == down)
            );
            assert!(
                matches!(events.next(), Some(InputEvent::Gyro { time, .. }) if time.host_ns == 200 && time.sensor_ns == stamp)
            );
        }
        assert!(matches!(
            events.next(),
            Some(InputEvent::Button {
                index: 1,
                down: true,
                ..
            })
        ));
        assert_eq!(queue.pop().unwrap().watermark, 201);
        assert_eq!(queue.events, 0);
        assert!(queue.pop().is_none());
    }

    #[test]
    fn empty_polls_at_8khz_cover_the_stale_input_window_in_order() {
        let mut queue = Queue::default();
        let stamps = (0..=MAX_EVENT_AGE_NS).step_by(125_000);
        for stamp in stamps.clone() {
            assert!(queue.publish(batch(stamp, Samples::new()), 0));
        }
        for stamp in stamps {
            assert_eq!(queue.pop().unwrap().watermark, stamp);
        }
        assert!(queue.pop().is_none());
    }

    #[test]
    fn overflow_fences_the_entire_interval_including_following_polls() {
        let mut q = Queue::default();
        for i in 0..MAX_POLLS {
            assert!(q.publish(batch(i as u64, Samples::new()), 0));
        }
        assert!(!q.publish(batch(5000, Samples::new()), 0));
        assert!(!q.publish(batch(5001, Samples::new()), 0));
        assert!(q.pop().is_none());
        assert_eq!(q.overflow.take().unwrap().polls, MAX_POLLS + 2);
        assert!(!q.publish(batch(5002, Samples::new()), 17));
        assert_eq!(q.overflow.take().unwrap().events, 17);
        assert!(q.publish(batch(5003, Samples::new()), 0));
        assert_eq!(q.pop().unwrap().watermark, 5003);
    }

    #[test]
    fn backlog_limits_fail_without_overwriting_earlier_edges() {
        let mut queue = Queue::default();
        let button = || InputEvent::Button {
            time: SampleTime {
                host_ns: 1,
                sensor_ns: 0,
            },
            index: 1,
            down: true,
        };
        queue
            .push(batch(1, (0..MAX_EVENTS).map(|_| button()).collect()))
            .unwrap();
        assert!(queue
            .push(batch(2, [button()].into_iter().collect()))
            .is_err());
        assert_eq!(queue.pop().unwrap().events.len(), MAX_EVENTS);
        for i in 0..MAX_POLLS {
            queue.push(batch(i as u64, Samples::new())).unwrap();
        }
        assert!(queue.push(batch(5000, Samples::new())).is_err());
        queue.discard();
        assert!(queue.pop().is_none());
        assert_eq!(queue.events, 0);
    }

    #[test]
    fn native_feedback_keeps_order_and_discards_old_commands_on_release() {
        let capture = Capture::simulated(Instant::now());
        let submit = capture.effect_writer();
        for byte in [10, 20] {
            submit(Effect {
                report: [byte; 47],
                active: true,
            })
            .unwrap();
        }
        {
            let feedback = capture.shared.feedback.lock().unwrap();
            assert_eq!(
                feedback
                    .effects
                    .iter()
                    .map(|e| e.report[2])
                    .collect::<Vec<_>>(),
                [10, 20]
            );
        }
        submit(Effect::reset()).unwrap();
        let pending = capture.shared.feedback.lock().unwrap();
        assert!(!pending.effects.is_empty());
        assert!(pending.effects.iter().all(|e| !e.active));
    }

    #[test]
    fn pending_feedback_coalesces_independent_updates_after_a_stop() {
        let capture = Capture::simulated(Instant::now());
        capture.feedback(FeedbackPlan {
            rumble: Some([1.; 2]),
            ..Default::default()
        });
        capture.stop_feedback();
        capture.feedback(FeedbackPlan {
            lightbar: Some([0.5; 3]),
            ..Default::default()
        });
        capture.feedback(FeedbackPlan {
            rumble: Some([0.2; 2]),
            ..Default::default()
        });
        let pending = capture.shared.feedback.lock().unwrap();
        assert!(pending.stop);
        let plan = pending.plan.as_ref().unwrap();
        assert_eq!(plan.lightbar, Some([0.5; 3]));
        assert_eq!(plan.rumble, Some([0.2; 2]));
    }
}
