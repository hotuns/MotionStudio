use crate::{calibration::Calibration, io_clock::IoClock};
mod capture;
mod flydigi;
use motion_core::feedback::HardwareRoute;
mod native_xinput;
mod output_worker;
mod preparation;
use preparation::{Candidate, Prepared, Ready};
use output_worker::Output;
mod curve_probe;
mod signals;
mod pipeline;
mod training;
mod stick_precision;
use capture::Capture;
use curve_probe::CurveProbe;
use anyhow::{bail, Context, Result};
use motion_core::{
    engine::{Engine, Frame, InputEvent, StickPosition},
    output::{
        emergency_stop, Dispatcher, ObserveSink,
        OutputBackend, Sink, SplitSink,
    },
    profile::{pressed_input_names, pressed_inputs, GamepadTarget, Profile},
    protocol::{
        CalibrationButton, CalibrationSessionId, Command, Event, OutputInterval, PadRegionCapture,
        PadShortcutEvent, Request, RunConfig, Status, PROTOCOL_VERSION,
    },
    sdl::{is_gameinput_path, Device, InputOrigin},
    shortcut::{
        validate_shortcut_rules, PadShortcut, PadShortcutEdges, ShortcutRule, ShortcutTrigger,
    },
    storage::{parse_profile, read_small},
    timing::{
        io_schedule::IoPass,
        Histogram, TickClock, WaitResult, MAX_EVENT_AGE_NS,
    },
    visibility::{self, VisibilityStatus},
};
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

const PAD_SHORTCUT_EVENT_LIMIT: usize = 64;
const IMU_REQUIRES_SENSORS: &str = "传感器直通需要同时支持陀螺仪和加速度计的手柄接口";
const DEVICE_SCAN_INTERVAL: Duration = Duration::from_secs(2);

// A shared profile describes the requested writer. Only the selected input
// can authorize a native feedback transport, regardless of virtual output.
fn feedback_route(profile: &Profile, device: Option<&Device>) -> HardwareRoute {
    let Some(device) = device.filter(|d| d.origin != InputOrigin::Virtual) else {
        return HardwareRoute::Sdl;
    };
    let requested = profile.feedback.hardware_route(profile.virtual_gamepad);
    match requested {
        HardwareRoute::Flydigi { .. }
            if motion_core::haptics::transport::supports_interface(device.vendor, device.product)
                && device.path.starts_with(r"\\?\") => requested,
        HardwareRoute::DualSense { .. }
            if motion_core::dualsense_relay::supports_triggers(device) => requested,
        _ => HardwareRoute::Sdl,
    }
}

fn usable_input(device: &Device) -> bool {
    device.gamepad
        && !device.path.is_empty()
        && device.origin != InputOrigin::Virtual
        && device.open_error.is_none()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ScanSummary {
    usable: usize,
    physical_raw: usize,
    open_errors: usize,
}

impl ScanSummary {
    fn from_devices(devices: &[Device]) -> Self {
        Self {
            usable: devices.iter().filter(|d| usable_input(d)).count(),
            physical_raw: devices
                .iter()
                .filter(|d| !d.gamepad && d.origin == InputOrigin::Physical)
                .count(),
            open_errors: devices.iter().filter(|d| d.open_error.is_some()).count(),
        }
    }
}

struct CalibrationControls {
    session_id: CalibrationSessionId,
    armed_ns: u64,
}

fn probe_output(target: GamepadTarget) -> Result<()> {
    use motion_core::hidmaestro::maintenance::pending_restart;
    anyhow::ensure!(!pending_restart("hidmaestro")
        && (target != GamepadTarget::DualSense || !pending_restart("usbip")),
        "组件变更需要重启 Windows");
    motion_core::hidmaestro::probe()?;
    if target == GamepadTarget::DualSense {
        motion_core::dualsense::probe()?;
    }
    Ok(())
}

trait VisibilityLease {
    fn acquire(
        &mut self,
        path: &str,
        gameinput_container: Option<&str>,
        ids: &[String],
    ) -> Result<Option<VisibilityStatus>>;
    fn preparing(&mut self) -> Result<()>;
    fn verify(&mut self, protected: Vec<String>, gamepad: bool) -> Result<()>;
    fn heartbeat(&mut self) -> Result<Option<VisibilityStatus>>;
    fn release(&mut self) -> Result<VisibilityStatus>;
    fn recover(&mut self) -> Result<VisibilityStatus>;
}
struct DriverVisibility;
impl VisibilityLease for DriverVisibility {
    fn acquire(
        &mut self,
        path: &str,
        gameinput_container: Option<&str>,
        ids: &[String],
    ) -> Result<Option<VisibilityStatus>> {
        visibility::acquire(path, gameinput_container, ids)
    }
    fn preparing(&mut self) -> Result<()> {
        visibility::preparing()
    }
    fn verify(&mut self, protected: Vec<String>, gamepad: bool) -> Result<()> {
        visibility::verify_outputs(protected, gamepad)
    }
    fn heartbeat(&mut self) -> Result<Option<VisibilityStatus>> {
        visibility::heartbeat()
    }
    fn release(&mut self) -> Result<VisibilityStatus> {
        visibility::release()
    }
    fn recover(&mut self) -> Result<VisibilityStatus> {
        visibility::recover()
    }
}

pub enum Control {
    Request(Request),
    Reload {
        path: PathBuf,
        result: Box<Result<Profile, String>>,
    },
    Closed,
}
#[derive(Clone)]
pub struct Publisher(pub mpsc::SyncSender<Event>);
impl Publisher {
    pub fn reliable(&self, event: Event) -> Result<()> {
        self.0
            .try_send(event)
            .map_err(|_| anyhow::anyhow!("界面通信队列不可用，已停止输出"))
    }
    pub fn status(&self, status: Status) {
        let _ = self.0.try_send(Event::Status {
            status: Box::new(status),
        });
    }
}
pub fn watch_profiles(
    target: Arc<Mutex<Option<PathBuf>>>,
    tx: mpsc::SyncSender<Control>,
    done: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let mut previous: Option<(PathBuf, Result<String, String>)> = None;
        while !done.load(Ordering::Relaxed) {
            let path = target.lock().ok().and_then(|p| p.clone());
            if let Some(path) = path {
                let text = read_small(&path).map_err(|e| e.to_string());
                let current = (path.clone(), text.clone());
                if previous.as_ref() != Some(&current) {
                    let result =
                        text.and_then(|text| motion_core::storage::decode_profile(&text).map_err(|e| format!("{e:#}")));
                    if tx
                        .try_send(Control::Reload {
                            path,
                            result: Box::new(result),
                        })
                        .is_ok()
                    {
                        previous = Some(current);
                    }
                }
            } else {
                previous = None;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}

struct TriggerPreview {
    session: u64,
    revision: u64,
    triggers: [motion_core::adaptive::Trigger; 2],
    deadline: Instant,
}

pub struct Runtime {
    flydigi: Option<flydigi::Trial>,
    bt_audio: Option<motion_core::haptics::bt_audio::TestSession>,
    trigger_preview: Option<TriggerPreview>,
    dll: PathBuf,
    sdl: Option<Capture>,
    config: Option<RunConfig>,
    engine: Option<Engine>,
    training: Option<training::Session>,
    output: Option<Output>,
    calibration: Option<Calibration>,
    pending_reload: Option<Ready>,
    pending_engine: Option<Box<Prepared>>,
    profile_identity: Option<Arc<[u8]>>,
    pub status: Status,
    health: Arc<motion_core::protocol::RecoveryStats>,
    last_ack: Option<Arc<[motion_core::output::AckStats; 2]>>,
    restarts: std::collections::VecDeque<Instant>,
    publisher: Publisher,
    watch: Arc<Mutex<Option<PathBuf>>>,
    next_discovery: Instant,
    last_scan: Option<ScanSummary>,
    missing_since: Option<Instant>,
    last_status: Instant,
    last_radial: Option<(usize, Option<usize>)>,
    status_build_started: Option<Instant>,
    output_watch: Option<Instant>,
    last_advance: Instant,
    // A sliced drain resumes immediately without advancing the input clock.
    input_watermark: Option<u64>,
    deferred_event: Option<InputEvent>,
    last_output_flush: Option<Instant>,
    interval_work: OutputInterval,
    output_overrun: Histogram,
    press_handoffs: Vec<motion_core::engine::PressHandoff>,
    io_clock: IoClock,
    mapping_clock: TickClock,
    last_stats: Instant,
    rate_baseline: [u64; 3],
    pipeline: pipeline::Pipeline,
    last_samples: u64,
    last_gyro_host_ns: Option<u64>,
    signals: signals::Signals,
    precision: Option<stick_precision::Session>,
    navigation: motion_core::navigation::Navigation,
    processing: Histogram,
    queue: Histogram,
    visibility: Box<dyn VisibilityLease>,
    capture_until: Option<Instant>,
    capture_releasing: bool,
    active_layers: Vec<usize>,
    layer_activation: motion_core::layers::LayerActivation,
    seeding: bool,
    resync_input: bool,
    measurement_input_interrupted: bool,
    calibration_controls: Option<CalibrationControls>,
    curve_probe: Option<CurveProbe>,
    consumed_calibration_buttons: BTreeSet<u8>,
    pad_shortcut_edges: Vec<PadShortcutEdges>,
    feedback: motion_core::feedback::FeedbackRouter,
    cue_until: Option<Instant>,
    cue_level: f32,
    relay_game_grip: [u8; 4],
    last_game_levels: motion_core::feedback::FeedbackFrame,
    grip_rumble: Option<motion_core::dualsense::GripRumble>,
    adaptive: motion_core::adaptive::Overrides,
    stop_on_disconnect: bool,
    lights: motion_core::controller_lights::Lights,
    indicators: motion_core::controller_lights::Indicators,
    next_lights: Instant,
    parked: bool,
    pcm_route: motion_core::dualsense::PcmRoute,
    sony_relay: Option<motion_core::dualsense_relay::Relay>,
    haptics: Option<motion_core::haptics::Session>,
    haptic_identity: Option<(String, Vec<u8>)>,
    // Never publish the hardware UID to the UI or the connection report.
    native_uid: Option<Vec<u8>>,
    last_feedback: Instant,
    last_supervision: Option<Instant>,
    probe_port: motion_core::haptics::probe::Port,
    grip_playback: Option<motion_core::haptics::probe::Playback>,
    apex_mode: Option<[u8; 2]>,
}
impl Runtime {
    fn gamepad_output_configured(&self) -> bool {
        self.config.as_ref().is_some_and(|config| {
            config.emit && config.profile.virtual_gamepad != GamepadTarget::None
        })
    }

    fn record_health(&mut self, kind: &str, detail: impl AsRef<str>, cause: bool) {
        let health = Arc::make_mut(&mut self.health);
        let detail: String = detail.as_ref().chars().take(240).collect();
        if cause && health.first_cause.is_none() {
            health.first_cause = Some(detail.clone());
        }
        if health.events.len() >= 24 { health.events.pop_front(); }
        health.events.push_back(motion_core::protocol::RecoveryEvent {
            at_ms: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default().as_millis() as u64,
            kind: kind.into(),
            detail,
        });
    }

    fn remember_ack(&mut self) {
        let Some(ack) = self.status.stats.output.hid_ack.clone() else { return };
        for (index, current) in ack.iter().enumerate() {
            let previous = self.last_ack.as_ref().map(|a| &a[index])
                .filter(|old| old.waits <= current.waits);
            let slow = current.over_20_ms.saturating_sub(previous.map_or(0, |old| old.over_20_ms));
            if slow != 0 {
                let kind = if index == 0 { "keyboard_ack" } else { "mouse_ack" };
                self.record_health(kind, format!("确认等待达到 20 ms 共 {} 次，峰值 {} μs", slow, current.wait_peak_us), false);
            }
        }
        self.last_ack = Some(ack);
    }

    fn status_snapshot(&self) -> Status {
        let mut status = self.status.clone();
        if status.emitting && !status.ui_navigation && !self.output_paused() {
            status.radial_menu = self.engine.as_ref().and_then(Engine::radial_view);
        }
        if self.connected_input().is_some() {
            status.power = self.sdl.as_ref().and_then(Capture::power);
            status.light_error = self.sdl.as_ref().is_some_and(Capture::light_error);
        }
        status.bt_audio = self.bt_audio.as_ref().and_then(|s| s.meter());
        status.training = self.training.as_ref().map(|s| s.view.clone());
        status.stats.recovery = Some(self.health.clone());
        if !status.emitting && status.stats.output.hid_ack.is_none() {
            status.stats.output.hid_ack = self.last_ack.clone();
        }
        if let Some(output) = &self.output {
            status.stats.pad_button_edges = output.pad_button_edges();
        }
        status.curve_probe = self.curve_probe.map(|probe| probe.status);
        status.mouse_display_sync = self.io_clock.status();
        status.feedback = self.feedback.status.clone();
        if self.engine.is_some() && status.device.is_some() {
            status.signal_preview = self.sdl.as_ref().and_then(|sdl| self.signals.preview(sdl.now_ns()));
        }
        if let Some(scan)=&self.grip_playback {status.haptic_probe=Some(scan.report.clone());}
        if let Some(relay) = &self.sony_relay {
            status.feedback.haptics = relay.audio_status();
            status.feedback.dualsense_warning = relay.warning.clone();
            status.feedback.rumble = relay.rumble_levels();
            status.feedback.active = status.emitting && !self.output_paused() && !status.ui_navigation;
        }
        status.output_gamepad = self
            .output
            .as_ref()
            .filter(|_| self.parked || self.gamepad_output_configured())
            .and_then(|output| output.gamepad_status());
        let mapping_visible = !self.output_paused() && !status.ui_navigation;
        if (status.emitting || status.state == "observing") && (mapping_visible || self.curve_probe.is_some()) {
            status.output_preview = self.output.as_ref().map(Output::preview);
            if mapping_visible {
                status.mapping = self.engine.as_ref().map(Engine::mapping_status).unwrap_or_default();
            }
        }
        if let Some(engine) = &self.engine {
            status.processed_axes = engine.processed_axes();
            status.motion = engine.motion.telemetry.clone();
        }
        status.motion.filters = self
            .engine
            .as_ref()
            .map(|engine| engine.motion.custom_filters.statuses())
            .unwrap_or_default();
        status
    }
    fn publish_status(&self) {
        self.publisher.status(self.status_snapshot());
    }
    pub fn new(dll: PathBuf, publisher: Publisher, watch: Arc<Mutex<Option<PathBuf>>>) -> Self {
        let now = Instant::now();
        Self {
            dll,
            publisher,
            watch,
            sdl: None,
            config: None,
            engine: None,
            training: None,
            output: None,
            calibration: None,
            pending_reload: None,
            pending_engine: None,
            profile_identity: None,
            health: Arc::default(),
            last_ack: None,
            restarts: Default::default(),
            status: Status::default(),
            next_discovery: Instant::now(),
            last_scan: None,
            missing_since: None,
            last_status: Instant::now(),
            last_radial: None,
            status_build_started: None,
            output_watch: None,
            precision: None,
            last_advance: now,
            input_watermark: None,
            deferred_event: None,
            last_output_flush: None,
            interval_work: OutputInterval::default(),
            output_overrun: Histogram::default(),
            press_handoffs: vec![],
            io_clock: IoClock::new(now),
            mapping_clock: TickClock::default(),
            last_stats: Instant::now(),
            rate_baseline: [0; 3],
            pipeline: Default::default(),
            last_samples: 0,
            last_gyro_host_ns: None,
            signals: Default::default(),
            navigation: Default::default(),
            processing: Histogram::default(),
            queue: Histogram::default(),
            visibility: Box::new(DriverVisibility),
            capture_until: None,
            capture_releasing: false,
            active_layers: vec![],
            layer_activation: Default::default(),
            seeding: false,
            resync_input: false,
            measurement_input_interrupted: false,
            calibration_controls: None,
            curve_probe: None,
            consumed_calibration_buttons: BTreeSet::new(),
            pad_shortcut_edges: vec![],
            feedback: Default::default(),
            last_game_levels: Default::default(),
            cue_until: None, cue_level: 0., relay_game_grip: [0;4],
            grip_rumble: None,
            flydigi: None,
            bt_audio: None,
            trigger_preview: None,
            adaptive: Default::default(),
            stop_on_disconnect: false,
            lights: Default::default(),
            indicators: Default::default(),
            next_lights: Instant::now(),
            parked: false,
            pcm_route: Default::default(),
            sony_relay: None,
            haptics: None,
            haptic_identity: None,
            native_uid: None,
            last_feedback: Instant::now(),
            last_supervision: None,
            probe_port: Default::default(),
            grip_playback: None,
            apex_mode: None,
        }
    }
    fn clear_outputs(&mut self) -> Result<()> {
        self.finish_precision(true);
        self.press_handoffs.clear();
        if let Some(engine) = &mut self.engine {
            engine.set_handoff_blocked(BTreeSet::new());
        }
        let feedback_release = self.reset_feedback();
        if let Some(output) = &mut self.output {
            output.reset()?;
        }
        feedback_release
    }
    fn clear_outputs_or_fault(&mut self) -> Result<()> {
        if let Err(error) = self.clear_outputs() {
            self.fault(format!("输出已暂停：{error:#}"));
            return Err(error);
        }
        Ok(())
    }
    fn hardware_route(&self) -> HardwareRoute {
        self.engine.as_ref().map_or(HardwareRoute::Sdl, |e| feedback_route(&e.profile, self.status.device.as_ref()))
    }
    fn reset_feedback(&mut self) -> Result<()> {
        if let Some(sdl) = &self.sdl {sdl.steam_feedback(false);}
        self.set_indicators(Default::default(), None);
        self.end_trigger_preview();
        self.end_flydigi()?;
        let cue_owned = self.cue_until.take().is_some();
        self.cue_level = 0.;
        self.relay_game_grip = [0;4];
        self.last_game_levels = Default::default();
        if let Some(engine) = &mut self.engine { engine.pending_haptic = Default::default(); }
        self.end_grip_playback();
        self.signals.motors([0.; 2]);
        self.apex_mode=None;
        if let Some(grip) = &self.grip_rumble { grip.levels(false); }
        if let Some(session) = &self.haptics {
            session.bus.suspend();
        }
        let owned = cue_owned || self.feedback.status.active
            || self.feedback.status.rumble != [0.; 2]
            || self.feedback.status.lightbar.is_some();
        let sequence = self
            .output
            .as_mut()
            .and_then(|output| output.feedback())
            .map_or(0, |frame| frame.sequence);
        let config = self
            .engine
            .as_ref()
            .map(|engine| engine.profile.feedback.clone())
            .unwrap_or_default();
        self.last_game_levels.sequence = sequence;
        self.feedback.suspend(sequence, &config);
        let native_grips = self.hardware_route().flydigi_grips();
        if let Some(sdl) = self.sdl.as_mut().filter(|_| owned && self.sony_relay.is_none()) {
            if native_grips {
                sdl.feedback(motion_core::feedback::FeedbackPlan {
                    clear_lightbar: true,
                    ..Default::default()
                });
            } else {
                sdl.stop_feedback();
            }
        }
        let release = self.adaptive.update(None, [None; 2]);
        if self.sony_relay.is_none() { self.write_triggers(release)?; }
        if let Some(relay) = &mut self.sony_relay { relay.update(false, 0, [None; 2], &[], None, None, 0.)?; }
        Ok(())
    }
    // Restore only controls already consumed by the mapping thread. A newer
    // device snapshot here could overtake a queued press or release.
    fn seed_controls(engine: &mut Engine, status: &Status) {
        let time = motion_core::timing::SampleTime {
            host_ns: engine.layer_time_ns(),
            sensor_ns: 0,
        };
        for (index, &down) in status.buttons.iter().enumerate() {
            engine.process_snapshot(&InputEvent::Button { time, index: index as u8, down });
        }
        for (index, &value) in status.axes.iter().enumerate() {
            engine.process_snapshot(&InputEvent::Axis {
                time, index: index as u8, value: motion_core::engine::axis_to_i16(value),
            });
        }
        for (pad, contacts) in status.touches.iter().enumerate() {
            for (finger, contact) in contacts.iter().enumerate().filter(|(_, c)| c.active) {
                engine.process_snapshot(&InputEvent::Touch {
                    time, pad: pad as u8, finger: finger as u8, active: true,
                    x: contact.x, y: contact.y, pressure: contact.pressure,
                });
            }
        }
    }
    fn end_grip_playback(&mut self) {
        if let Some(mut scan) = self.grip_playback.take() {
            // Discard accumulated actions, including gyro motion caused by the preview.
            if let Some(engine) = &mut self.engine {
                engine.reset();
                if self.sdl.as_ref().is_some_and(Capture::is_connected) {
                    Self::seed_controls(engine, &self.status);
                }
            }
            scan.report.running = false;
            self.status.haptic_probe = Some(scan.report);
            self.probe_port.gate(false);
            self.track_pad_shortcut(true);
        }
    }

    fn haptic_probe(
        &mut self,
        revision: u64,
        session: u64,
        preview: Option<motion_core::haptics::probe::Effect>,
    ) -> Result<()> {
        use motion_core::haptics::probe::{Playback, Route};
        let Some(effect) = preview else {
            if self.grip_playback.as_ref().is_some_and(|scan| {
                scan.report.revision == revision && scan.report.session == session
            }) {
                self.clear_outputs_or_fault()?;
            }
            return Ok(());
        };
        anyhow::ensure!(effect.valid(), "震动体验参数超出范围。");
        let available = self.engine.as_ref().is_some_and(|engine| {
            let cfg = &engine.profile.feedback;
            match effect.route {
                Route::Apex => cfg.audio_haptics_enabled && self.probe_port.ready()
                    && self.haptics.as_ref().is_some_and(|h| h.bus.identity().is_some()),
                Route::DualSense => cfg.dualsense_native() && self.probe_port.ready()
                    && self.sony_relay.as_ref().is_some_and(|relay| relay.grips_enabled),
                Route::Rumble => cfg.rumble_enabled && self.sony_relay.is_none()
                    && (self.haptics.as_ref().is_some_and(|h| h.bus.identity().is_some())
                        || self.status.device.as_ref().is_some_and(|d| d.rumble)),
            }
        });
        anyhow::ensure!(
            available && self.gamepad_output_configured()
                && self.status.emitting && !self.status.ui_navigation
                && self.status.state == "running" && self.status.revision == revision
                && !self.output_paused() && self.active_layers.is_empty()
                && self.engine.as_ref().is_some_and(|engine| !engine.is_measuring()),
            "请应用对应的震动设置，启动映射并回到基础层。"
        );
        let feedback = &self.engine.as_ref().context("No active profile")?.profile.feedback;
        let gain = if effect.route == Route::Rumble { feedback.rumble_gain } else { feedback.audio_haptics_gain };
        anyhow::ensure!(gain > 0., "当前通道的震动强度为零，请调高并应用后再体验。");
        self.clear_outputs_or_fault()?;
        self.probe_port.gate(true);
        self.status.haptic_probe = None;
        self.grip_playback = Some(Playback::new(revision, session, effect));
        Ok(())
    }
    fn end_trigger_preview(&mut self) {
        if self.trigger_preview.take().is_none() { return; }
        if let Some(engine) = &mut self.engine {
            engine.reset();
            if self.sdl.as_ref().is_some_and(Capture::is_connected) {
                Self::seed_controls(engine, &self.status);
            }
        }
        self.track_pad_shortcut(true);
    }

    fn preview_triggers(&mut self, revision: u64, session: u64, begin: bool,
        draft: Option<Box<motion_core::adaptive::Preview>>) -> Result<()> {
        let owner = self.trigger_preview.as_ref()
            .is_some_and(|p| p.revision == revision && p.session == session);
        let Some(draft) = draft else {
            if owner { self.end_trigger_preview(); }
            return Ok(());
        };
        let now = Instant::now();
        anyhow::ensure!(self.status.revision == revision
            && matches!(self.status.state.as_str(), "running" | "observing")
            && !self.status.ui_navigation && self.active_layers.is_empty()
            && self.sdl.as_ref().is_some_and(Capture::is_connected)
            && self.status.device.as_ref().is_some_and(motion_core::dualsense_relay::supports_triggers)
            && self.engine.as_ref().is_some_and(|engine| !engine.is_measuring())
            && if begin { !self.output_paused() } else { owner && self.trigger_preview.as_ref()
                .is_some_and(|p| now < p.deadline) },
            "请连接 DualSense 并回到基础层后重新预览。");
        let triggers = draft.resolve()?;
        if begin {
            // Pause mapped input while keeping the native relay's game levels
            // so that ending a preview can restore both independent sides.
            self.finish_precision(true);
            self.press_handoffs.clear();
            if let Some(engine) = &mut self.engine { engine.set_handoff_blocked(BTreeSet::new()); }
            if let Some(output) = &mut self.output {
                if let Err(error) = output.reset() {
                    self.fault(error.to_string());
                    return Err(error);
                }
            }
        }
        // A live preview is renewed by the editor. Only a missed heartbeat expires it.
        self.trigger_preview = Some(TriggerPreview {
            session, revision, triggers, deadline: now + Duration::from_millis(1500),
        });
        Ok(())
    }

    fn output_paused(&self) -> bool {
        self.trigger_preview.is_some() || self.grip_playback.is_some()
            || self.calibration.is_some()
            || self.status.binding_capture
            || self.resync_input
            || self.measurement_input_interrupted
            || self.curve_probe.is_some()
    }
    fn write_triggers(&self, updates: motion_core::adaptive::Updates) -> Result<()> {
        if updates.iter().any(Option::is_some) {
            if let Some(sdl) = self.sdl.as_ref().filter(|sdl| sdl.is_connected()) {
                sdl.effect_writer()(motion_core::dualsense_relay::Effect::triggers(
                    updates, self.adaptive.owned(),
                ))?;
            }
        }
        Ok(())
    }

    fn set_indicators(&mut self, next: motion_core::controller_lights::Indicators, restore: Option<[f32; 3]>) {
        if self.indicators != next {
            if let Some(sdl) = &self.sdl { sdl.indicators(next, restore); }
            self.indicators = next;
        }
    }
    fn update_feedback(&mut self) {
        self.tick_flydigi();
        if self.status.device.as_ref().is_some_and(motion_core::sdl::steam::native) {
            if let Some(sdl) = &self.sdl {
                sdl.steam_feedback(self.status.emitting && !self.status.ui_navigation && !self.output_paused()
                    && !self.status.binding_capture && self.curve_probe.is_none()
                    && !self.engine.as_ref().is_some_and(Engine::is_measuring));
            }
        }
        let route = self.hardware_route();
        let now = Instant::now();
        if self.trigger_preview.as_ref().is_some_and(|p| now >= p.deadline
            || p.revision != self.status.revision || self.status.ui_navigation) {
            self.end_trigger_preview();
        }
        let probing = self.grip_playback.is_some();
        let active = self.status.emitting
            && self.gamepad_output_configured()
            && (probing || self.trigger_preview.is_some() || !self.output_paused())
            && !self.status.ui_navigation;
        if now >= self.next_lights {
            self.next_lights = now + Duration::from_millis(80);
            let frame = if self.lights != Default::default() && self.status.emitting
                && !self.status.ui_navigation && !self.output_paused()
                && self.status.device.as_ref().is_some_and(|device| device.origin == InputOrigin::Physical
                    && motion_core::dualsense_relay::supports_triggers(device)) {
                let battery = self.sdl.as_ref().and_then(Capture::power).and_then(|p| p.percent);
                self.lights.frame(self.sdl.as_ref().map_or(0, |s| s.now_ns()/1_000_000),
                    !self.active_layers.is_empty(), battery, self.status.axes[4].max(self.status.axes[5]))
            } else { Default::default() };
            let restore = self.status.emitting && !self.output_paused() && !self.status.ui_navigation;
            self.set_indicators(frame, self.feedback.status.lightbar.filter(|_| restore));
        }
        let pending = self.engine.as_mut().map(|e| std::mem::take(&mut e.pending_haptic)).unwrap_or_default();
        let was_cue = self.cue_until.is_some();
        let enabled = self.status.emitting && !self.status.ui_navigation && !self.output_paused()
            && self.engine.as_ref().is_some_and(|e| !e.is_measuring() && e.profile.feedback.rumble_enabled);
        let now = Instant::now();
        let coil = match pending {
            motion_core::profile::CueStrength::Coil(cue) if enabled && !probing
                && route.flydigi_grips() && self.engine.as_ref().is_some_and(|e|e.profile.feedback.flydigi.mix().is_some()) => Some(cue),
            _=>None,
        };
        if enabled && !pending.off() && coil.is_none() {
            self.cue_until = Some(now + Duration::from_millis(65));
            self.cue_level = pending.level();
        } else if !enabled || self.cue_until.is_some_and(|until| now >= until) {
            self.cue_until = None;
            self.cue_level = 0.;
        }
        let frame = self.output.as_mut().and_then(|output| output.feedback());
        // Local effects work for mouse-only mappings too. Only the native
        // relay may supply game effects, and it remains the sole writer when open.
        let native = self.sony_relay.is_some();
        let settings = self.engine.as_ref().filter(|e| self.status.emitting
            && !self.status.ui_navigation && !self.output_paused() && !e.is_measuring()
            && self.status.device.as_ref().is_some_and(motion_core::dualsense_relay::supports_triggers))
            .map(|e| motion_core::adaptive::resolve(e.profile.feedback.right_trigger,
                e.profile.feedback.left_trigger, &e.profile.trigger_stages, &e.profile.input))
            .or_else(|| self.trigger_preview.as_ref().map(|p| p.triggers));
        let incoming = frame.as_ref().filter(|_| native && active && matches!(route, HardwareRoute::DualSense { triggers: true, .. }))
            .map_or([None; 2], |f| f.trigger_updates);
        if active && !probing && !self.output_paused() && self.engine.as_ref().is_some_and(|e| e.profile.virtual_gamepad == GamepadTarget::DualSense && !e.is_measuring()) {
            if let (Some(worker),Some(frame))=(&self.haptics,&frame) { worker.bus.incoming(frame.trigger_updates); }
        }
        let changes = self.adaptive.update(settings, incoming);
        if !native {
            if let Err(error) = self.write_triggers(changes) {
                self.fault(error.to_string());
                return;
            }
        }
        if frame.is_some() || self.grip_rumble.is_some() || was_cue || self.cue_until.is_some()
            || (native && changes.iter().any(Option::is_some)) {
            // A worker tick without a new frame must preserve game levels while
            // the cue expires, without replaying trigger, grip or speaker edges.
            let mut frame = if let Some(frame) = frame {
                self.last_game_levels.sequence = frame.sequence;
                self.last_game_levels.rumble = frame.rumble;
                self.last_game_levels.lightbar = frame.lightbar;
                frame
            } else { self.last_game_levels.clone() };
            let mut cfg = self
                .engine
                .as_ref()
                .map(|engine| engine.profile.feedback.clone())
                .unwrap_or_default();
            if probing {
                // Drain the game during playback. Use the applied gains and transport.
                frame = Default::default();
                cfg.lightbar_enabled = false;
            }
            if route.flydigi_grips() && cfg.audio_haptics_enabled {
                if let Some(command) = frame.grip_updates.last() {
                    self.apex_mode = Some([command[0], command[1]]);
                }
                if self
                    .apex_mode
                    .is_some_and(|[mode, improved]| mode & 1 == 0 && improved == 0)
                {
                    frame.rumble = [0.; 2];
                }
            }
            let now = self.sdl.as_ref().map_or(0, |sdl| sdl.now_ns() / 1_000_000);
            if self.sony_relay.is_some() {
                cfg.rumble_enabled = false;
            }
            let grips = if let Some(playback) = &self.grip_playback {
                // Use the router's independent level input. Never latch a synthetic
                // ping in the virtual device or reuse a game's last rumble command.
                playback.rumble().unwrap_or_default()
            } else {
                self.grip_rumble.as_ref()
                    .map_or([0.; 2], |bus| bus.levels(active && cfg.rumble_enabled))
            };
            let grips = if route.flydigi_grips() && cfg.flydigi.force_pad() && cfg.audio_haptics_enabled {
                grips.map(|v| (v*cfg.audio_haptics_gain).min(1.))
            } else { grips };
            let cue = self.cue_level;
            let mixed = grips.map(|level| level.max(cue));
            let had_light = self.feedback.status.lightbar.is_some();
            let mut plan = self.feedback.tick(&frame, &cfg, active || self.cue_until.is_some(), now, mixed);
            if self.indicators.rgb.is_some() && !self.sdl.as_ref().is_some_and(Capture::light_error) {
                plan.lightbar = None;
                plan.clear_lightbar = false;
            }
            if let Some(relay) = &mut self.sony_relay {
                frame.filter_native_rumble(active && cfg.dualsense_rumble, cfg.rumble_gain);
                if !active || !cfg.dualsense_rumble || probing {
                    if self.relay_game_grip != [0; 4] { frame.grip_updates.push([0; 4]); }
                    self.relay_game_grip = [0; 4];
                } else if let Some(command) = frame.grip_updates.last() { self.relay_game_grip = *command; }
                if cue > 0. || was_cue {
                    let mut grip = self.relay_game_grip;
                    if cue > 0. {
                        grip[0] |= 1;
                        let motor = (255. * cue * cfg.rumble_gain) as u8;
                        grip[2] = grip[2].max(motor);
                        grip[3] = grip[3].max(motor);
                        for update in &mut frame.grip_updates {
                            update[0] |= 1; update[2] = update[2].max(motor); update[3] = update[3].max(motor);
                        }
                    }
                    if frame.grip_updates.last() != Some(&grip) { frame.grip_updates.push(grip); }
                }
                if let Err(error) = relay.update(
                    active,
                    self.config.as_ref().map_or(0, |c| c.dualsense_speaker_volume),
                    changes,
                    &frame.grip_updates,
                    plan.lightbar.or_else(|| (plan.clear_lightbar && had_light).then_some([0.; 3])),
                    frame.speaker_test,
                    cfg.audio_haptics_gain,
                ) {
                    self.fault(error.to_string());
                    return;
                }
                if probing && !relay.grips_enabled { self.end_grip_playback(); }
            }
            let levels = self.sony_relay.as_ref().map_or(self.feedback.status.rumble, |r| r.rumble_levels());
            self.signals.motors(if active { levels } else { [0.; 2] });
            if let Some((grips, gain)) = self.sony_relay.as_ref().and_then(|relay| {
                relay
                    .bluetooth_audio
                    .as_ref()
                    .map(|session| (session, cfg.audio_haptics_gain))
            }) {
                grips.bus.configure(
                    cfg.haptic_tuning,
                    frame.grip_updates.last().map(|v| [v[0], v[1]]),
                );
                grips.bus.update(active, gain, [0.; 2]);
            }
            if let Some(limit)=cfg.flydigi_brightness.filter(|_| self.status.device.as_ref().is_some_and(|d|d.vendor==0x37d7)) {
                plan.lightbar=plan.lightbar.map(|rgb|rgb.map(|v|v * f32::from(limit)/100.));
            }
            if route.flydigi_grips() { plan.rumble = None; }
            if let Some(sdl) = self.sdl.as_mut().filter(|_| self.sony_relay.is_none()) {
                sdl.feedback(plan);
            }
        }
        // Refresh the hardware watchdog even when the virtual device has no new feedback.
        if let (Some(worker), Some(engine)) = (&self.haptics, &self.engine) {
            let cfg = &engine.profile.feedback;
            let controls = self.status.emitting && !self.status.ui_navigation
                && !self.output_paused() && !engine.is_measuring() && !probing;
            let axes = if controls { [self.status.axes[4], self.status.axes[5]] } else { [0.; 2] };
            worker.bus.controls(cfg.flydigi.resolved(&engine.profile), axes);
            if route.flydigi_grips() {
                worker.bus.configure(cfg.haptic_tuning, self.apex_mode);
                worker.bus.update(active || controls, cfg.audio_haptics_gain, self.feedback.status.rumble);
                if let Some(cue)=coil { worker.bus.play_cue(cue,cfg.rumble_gain); }
            } else {
                worker.bus.update(controls, 1., [0.; 2]);
            }
            let status = worker.bus.status();
            self.feedback.status.haptics = Some(status.clone());
            if let Some(error) = status.error {
                self.fault(format!("Flydigi feedback failed: {error}"));
                return;
            }
        }
        if let Some(scan) = &mut self.grip_playback {
            if !active || !scan.pump(&mut self.probe_port) {
                let _ = self.clear_outputs_or_fault();
            }
        }
    }
    fn close_output(&mut self) -> Result<()> {
        self.close_output_impl(false, false)
    }
    fn close_output_impl(&mut self, disconnected: bool, retain: bool) -> Result<()> {
        self.pcm_route.replace(None);
        // Neutralize before waiting on potentially slow physical HID cleanup.
        let park = if retain {
            self.output.as_mut().context("Missing output")?.park()
        } else { Ok(()) };
        self.bt_audio.take();
        self.io_clock.set_enabled(false);
        self.last_output_flush = None;
        if let Some(output) = &self.output {
            self.status.stats.mouse_counts = output.mouse_counts();
            self.status.stats.output = output.stats();
        }
        if disconnected && self.sony_relay.take().is_some() {
            self.feedback.status.haptics = None;
        }
        let mut result = park.and(self.clear_outputs());
        if let Some(output) = &self.output {
            self.status.stats.pad_button_edges = output.pad_button_edges();
            self.status.stats.output = output.stats();
            self.status.stats.mouse_counts = output.mouse_counts();
        }
        self.remember_ack();
        if let Err(error) = self.stop_haptics() {
            // A removed HID link cannot acknowledge restoration. Keep its
            // diagnostic, but let the original input reconnect path continue.
            // Keyboard/mouse release failures still propagate and fault.
            if !disconnected {
                result = match result {
                    Ok(()) => Err(error),
                    Err(release) => Err(anyhow::anyhow!(
                        "{release:#}; haptic cleanup failed: {error:#}"
                    )),
                };
            }
        }
        self.parked = retain && result.is_ok();
        self.status.emitting = false;
        if !self.parked {
            self.output.take(); // Dispatcher retries releases on Drop.
            self.status.output_backend = None;
            self.status.mapping_paused = false;
        }
        result
    }
    fn stop_haptics(&mut self) -> Result<()> {
        self.pcm_route.replace(None);
        self.end_grip_playback();
        self.probe_port = Default::default();
        self.grip_rumble.take();
        // Relay drop suspends and joins optional audio workers. A failed audio
        // transport must not turn a normal mapping stop into an output fault.
        self.sony_relay.take();
        if let Some(mut session) = self.haptics.take() {
            if let (Some(device), Some(uid)) = (&self.status.device, session.bus.identity()) {
                self.haptic_identity = Some((device.path.clone(), uid));
            }
            let stopped = session.stop();
            self.feedback.status.haptics = Some(session.bus.status());
            stopped?;
        }
        Ok(())
    }
    fn connected_input(&self) -> Option<&Device> {
        self.status
            .device
            .as_ref()
            .filter(|_| self.sdl.as_ref().is_some_and(Capture::is_connected))
    }
    fn close_input(&mut self) {
        let _ = self.end_flydigi();
        self.status.flydigi = None;
        self.bt_audio.take();
        self.training = None;
        self.input_watermark = None;
        self.deferred_event = None;
        self.sdl.take();
        self.last_scan = None;
        self.missing_since = None;
        self.calibration_controls = None;
        self.curve_probe = None;
        self.consumed_calibration_buttons.clear();
        self.resync_input = false;
        self.measurement_input_interrupted = false;
        self.status.device = None;
        self.status.buttons.fill(false);
        self.status.axes = [0.0; 6];
        self.status.touches = Default::default();
        self.status.gyro = [0.0; 3];
    }
    pub fn stop(&mut self, message: &str) -> Result<()> {
        self.finish_session(message, false)
    }
    fn stop_mapping(&mut self, message: &str) -> Result<()> {
        let keep_input = self.connected_input().is_some();
        let result = self.finish_session(message, keep_input);
        if let Some(sdl) = &mut self.sdl {
            // Keep the selected handle for button and stick monitoring. Sensors
            // are enabled again in place when observation or mapping starts.
            let _ = sdl.set_sensors(false, false);
            self.status.gyro = [0.0; 3];
        }
        result
    }
    fn finish_session(&mut self, message: &str, keep_input: bool) -> Result<()> {
        self.pipeline = Default::default();
        self.status.stats.performance_window = None;
        self.training = None;
        self.input_watermark = None;
        self.deferred_event = None;
        self.update_timing_stats();
        self.status.stats.gyro_hz = 0.;
        self.status.stats.gyro_quality = None;
        self.calibration_controls = None;
        self.curve_probe = None;
        let mut result = self.close_output();
        if result.is_err() {
            let _ = motion_core::hidmaestro::shutdown();
        }
        self.engine.take();
        if !keep_input {
            self.close_input();
        }
        self.config.take();
        self.status.steam_controller = false;
        self.pending_engine = None;
        self.profile_identity = None;
        self.calibration.take();
        self.pending_reload = None;
        self.capture_until = None;
        self.capture_releasing = false;
        self.status.binding_capture = false;
        self.layer_activation = Default::default();
        self.active_layers.clear();
        self.status.active_layers.clear();
        self.seeding = false;
        self.resync_input = false;
        self.measurement_input_interrupted = false;
        if self.status.visibility.requested
            || self.status.visibility.active
            || self.status.visibility.error.is_some()
        {
            self.status.visibility.requested = false;
            match self.visibility.release() {
                Ok(status) => self.status.visibility = status,
                Err(error) => {
                    let message = format!("实体手柄恢复未完成：{error:#}");
                    self.status.visibility.error = Some(message.clone());
                    result = Err(anyhow::anyhow!(message));
                }
            }
        }
        *self
            .watch
            .lock()
            .map_err(|_| anyhow::anyhow!("Profile watcher unavailable"))? = None;
        self.status.state = "idle".into();
        self.status.message = message.into();
        if let Err(error) = &result {
            // Cleanup can return the same output or haptics worker failure.
            let detail = format!("{error:#}");
            let reported = message.strip_prefix("输出已暂停：")
                .or_else(|| message.strip_prefix("Haptic output failed: "))
                .unwrap_or(message);
            if !reported.contains(&detail) {
                self.status.message = format!("{message}；{detail}");
            }
        }
        self.status.input_chord.clear();
        self.status.ui_navigation = false;
        self.navigation.reset();
        self.status.navigation_events.clear();
        self.status.navigation_held.clear();
        self.reset_pad_shortcut_events();
        self.status.processed_axes = [0.0; 6];
        self.status.stick_regions = Default::default();
        self.status.pad_region_capture = Default::default();
        self.status.pad_outer_capture = Default::default();
        self.status.pad_inner_capture = Default::default();
        self.status.calibration_progress = 0.0;
        self.status.motion = Default::default();
        result
    }
    pub fn fault(&mut self, message: String) {
        self.record_health("fault", &message, true);
        let _ = self.stop(&message);
        let _ = motion_core::hidmaestro::shutdown();
        self.status.state = "faulted".into();
        self.publish_status();
    }
    fn dispatch(&mut self, mut frame: Frame) -> Result<()> {
        for handoff in &self.press_handoffs {
            handoff.merge(&mut frame);
        }
        if let Some(session) = &mut self.precision { session.mapped(frame.pad); }
        Self::apply_frame(&mut self.output, &frame)
    }
    fn dispatch_current(&mut self, between_slots: bool) -> Result<()> {
        let Some(engine) = &self.engine else { return Ok(()) };
        if !self.press_handoffs.is_empty() {
            return self.dispatch(engine.frame.clone());
        }
        let frame = &engine.frame;
        if let Some(session) = &mut self.precision { session.mapped(frame.pad); }
        if between_slots {
            if let Some(output) = &mut self.output {
                if output.stage_continuous(frame)? {
                    return Ok(());
                }
            }
        }
        Self::apply_frame(&mut self.output, frame)
    }
    fn apply_frame(
        output: &mut Option<Output>,
        frame: &Frame,
    ) -> Result<()> {
        if let Some(output) = output {
            output.apply(frame)?;
        }
        Ok(())
    }
    pub fn scan(&mut self) -> Result<()> {
        if self.status.ui_navigation {
            self.stop("正在重新检测手柄")?;
        }
        if self.config.is_some() {
            bail!("请先停止映射或观察，再重新检测设备；自动重连仍在后台工作");
        }
        // The user may click Scan between an arrival and the next list
        // publication. Keep a newly ready interface instead of resetting it.
        if self.last_scan.is_some_and(|scan| scan.usable == 0) && self.status.device.is_none() {
            let updated = self.sdl.as_ref().and_then(|sdl| sdl.devices().ok());
            if let Some(devices) = updated.filter(|list| list.iter().any(usable_input)) {
                self.next_discovery = Instant::now() + DEVICE_SCAN_INTERVAL;
                return self.publish_devices(devices);
            }
        }
        // Retain a fresh takeover handshake for missed status responses.
        self.close_input();
        self.refresh_devices()
    }
    fn publish_devices(&mut self, devices: Vec<Device>) -> Result<()> {
        let scan = ScanSummary::from_devices(&devices);
        if self.last_scan != Some(scan) {
            eprintln!(
                "[sdl] discovery usable={} physical_raw={} open_errors={}",
                scan.usable, scan.physical_raw, scan.open_errors
            );
            self.last_scan = Some(scan);
        }
        self.publisher.reliable(Event::Devices { devices })
    }
    fn refresh_devices(&mut self) -> Result<()> {
        self.next_discovery = Instant::now() + DEVICE_SCAN_INTERVAL;
        if self.sdl.is_none() {
            self.sdl = Some(Capture::load(&self.dll, self.io_clock.input_ready.clone())?);
        }
        let devices = self.sdl.as_mut().context("SDL unavailable")?.devices()?;
        self.publish_devices(devices)
    }
    fn start(&mut self, config: RunConfig) -> Result<()> {
        self.start_prepared(config, None)
    }
    fn start_prepared(&mut self, config: RunConfig, candidate: Candidate) -> Result<()> {
        self.finish_precision(true);
        anyhow::ensure!(config.dualsense_speaker_volume <= 100, "Invalid controller volume");
        config.io_rates.validate()?;
        let prepared = candidate.unwrap_or_else(|| Prepared::build(&config.profile))?;
        if config.device_path.trim().is_empty() {
            bail!("请先选择一个手柄接口");
        }
        if config.bias.iter().any(|v| !v.is_finite() || v.abs() > 0.15) {
            bail!("设备校准值无效");
        }
        config.sensor_calibration.validate()?;
        if config.emit {
            anyhow::ensure!(!config.auto_hide || !motion_core::hidmaestro::maintenance::pending_restart("hidhide"),
                "组件变更需要重启 Windows");
            probe_output(config.profile.virtual_gamepad)?;
        }
        let reuse = self
            .connected_input()
            .is_some_and(|device| device.path.eq_ignore_ascii_case(&config.device_path)
                && (!motion_core::sdl::steam::supported(device)
                    || self.config.as_ref().is_some_and(|old| old.steam_controller == config.steam_controller))
                && device.apex_input.is_none_or(|a| a.native.is_some() == a.use_native(config.flydigi_input)));
        let keep_input = reuse || (self.config.is_none() && self.status.device.is_none());
        if reuse {
            // HidHide and output teardown can take longer than the FIFO budget.
            if let Some(sdl) = &mut self.sdl {
                sdl.pause()?;
            }
        }
        self.finish_session("正在连接手柄", keep_input)?;
        // An explicit Start is a new user selection. Automatic reconnect does
        // not call start(), and retains the previous receiver-bound identity.
        self.haptic_identity = None;
        if !reuse { self.native_uid = None; }
        *self
            .watch
            .lock()
            .map_err(|_| anyhow::anyhow!("Profile watcher unavailable"))? =
            Some(config.profile_file.clone());
        self.status.steam_controller = config.steam_controller;
        self.status.profile_id = Some(config.profile_id.clone());
        self.status.profile_name = Some(config.profile.name.clone());
        self.status.state = if reuse && config.emit {
            self.status.message = "正在准备输出".into();
            "preparing_output"
        } else {
            "waiting"
        }
        .into();
        self.status.reload_error = None;
        self.status.stats = Default::default();
        self.rate_baseline = [0; 3];
        self.status.stats.io_rates = Some(config.io_rates);
        self.status.visibility.requested = config.emit && config.auto_hide;
        self.io_clock.set_rates(config.io_rates);
        self.profile_identity = Some(prepared.identity.clone());
        self.pending_engine = Some(prepared);
        self.config = Some(config);
        self.next_discovery = Instant::now();
        Ok(())
    }
    fn prepare_engine(&mut self) -> Result<()> {
        let config = self
            .config
            .as_ref()
            .context("Missing configuration")?
            .clone();
        // A full reconfiguration creates a fresh physical baseline. Pause
        // publication while installing/opening the target, which can take
        // seconds. Press-preserving profile handoff never calls this path.
        if let Some(sdl) = &mut self.sdl {
            sdl.pause()?;
        }
        let Prepared { mut engine, layers, .. } = *match self.pending_engine.take() {
            Some(prepared) => prepared,
            None => Prepared::build(&config.profile)?,
        };
        self.layer_activation = layers;
        self.active_layers.clear();
        self.status.active_layers.clear();
        engine.bias_rad_s = config.bias;
        engine.sensor_calibration = config.sensor_calibration;
        if let Some(device) = &self.status.device {
            engine.set_source_identity(device.vendor, device.product);
        }
        engine.set_steam_controller(self.status.device.as_ref().is_some_and(motion_core::sdl::steam::native));
        engine.set_touchpad_count(
            self.status
                .device
                .as_ref()
                .map_or(0, |device| device.touchpads),
        );
        self.training = None;
        self.engine = Some(engine);
        self.last_samples = 0;
        self.input_watermark = None;
        self.deferred_event = None;
        self.last_output_flush = None;
        self.output_overrun = Histogram::default();
        self.last_gyro_host_ns = None;
        self.signals.reset();
        self.status.stats.gyro_quality = None;
        self.processing = Histogram::default();
        self.queue = Histogram::default();
        self.last_stats = Instant::now();
        let mut pending_pcm = None;
        if config.emit {
            if config.auto_hide {
                self.visibility.preparing()?;
            }
            if self.output.is_none() {
                self.status.state = "preparing_output".into();
                self.status.message =
                    "正在准备输出；HIDMaestro 首次启用可能请求 Windows 管理员授权".into();
                self.publish_status();
            }
            if self.output.is_none() || self.parked {
                let target = config.profile.virtual_gamepad;
                let route = feedback_route(&config.profile, self.status.device.as_ref());
                if let HardwareRoute::Flydigi { config: flydigi, grips, .. } = route {
                    let device = self
                        .status
                        .device
                        .as_ref()
                        .context("Selected controller unavailable")?;
                    anyhow::ensure!(device.origin != InputOrigin::Virtual, "Select a physical Flydigi controller");
                    let sdl = self.sdl.as_mut().context("SDL unavailable")?;
                    sdl.stop_feedback();
                    let factory = sdl.haptic_factory(device)?;
                    let expected = self
                        .haptic_identity
                        .as_ref()
                        .filter(|(path, _)| path.eq_ignore_ascii_case(&device.path))
                        .map(|(_, uid)| uid.clone()).or_else(|| self.native_uid.clone());
                    self.haptics = Some(motion_core::haptics::Session::open(factory, expected, flydigi, grips, None)?);
                }
                if target == GamepadTarget::DualSense {
                    if let HardwareRoute::DualSense { speaker, grips, .. } = route {
                        let device = self.status.device.as_ref().context("Selected controller unavailable")?;
                        self.sony_relay = Some(motion_core::dualsense_relay::Relay::open(
                            device, speaker, grips,
                            self.sdl.as_ref().context("SDL unavailable")?.effect_writer(),
                        )?);
                    }
                    let pcm = if matches!(route, HardwareRoute::Flydigi { config: pad,pcm:true,.. } if pad.force_pad()) {
                        let grip = motion_core::dualsense::GripRumble::default();
                        let sink = grip.pcm_sink(None);
                        self.grip_rumble = Some(grip);
                        Some(sink)
                    } else if let Some(apex) = self.haptics.as_ref().filter(|_| matches!(route, HardwareRoute::Flydigi { pcm: true, .. })) {
                        Some(self.probe_port.connect(apex.bus.pcm_sink(), apex.bus.pcm_sink()))
                    } else if let Some(relay) = &self.sony_relay {
                        relay.pcm_sink().map(|game| {
                            if let Some(probe) = relay.pcm_sink().filter(|_| relay.grips_enabled) {
                                self.probe_port.connect(game, probe)
                            } else { game }
                        })
                    } else {
                        if self.status.device.as_ref().is_some_and(motion_core::dualsense_relay::supports_triggers) {
                            let grip = motion_core::dualsense::GripRumble::default();
                            let sink = grip.pcm_sink(None);
                            self.grip_rumble = Some(grip);
                            Some(sink)
                        } else {
                            None
                        }
                    };
                    pending_pcm = Some(pcm);
                }
            }
            if self.output.is_none() {
                let target = config.profile.virtual_gamepad;
                let sink: Box<dyn Sink + Send> = if target == GamepadTarget::DualSense {
                    let pad = motion_core::dualsense::DualSenseSink::new(Some(self.pcm_route.sink()))?;
                    let keys = motion_core::hidmaestro::HidMaestroSink::new(GamepadTarget::None)?;
                    Box::new(SplitSink::new(keys, pad))
                } else {
                    Box::new(motion_core::hidmaestro::HidMaestroSink::new(target)?)
                };
                self.last_ack = None;
                self.output = Some(Output::live(
                    Box::new(motion_core::flex_output::FlexVirtualSink::new(sink)),
                    target != GamepadTarget::None, self.io_clock.input_ready.clone(),
                )?);
            }
        } else if self.output.is_none() {
            self.output = Some(
                Output::Local(Dispatcher::new(Box::new(ObserveSink) as Box<dyn Sink>).with_scheduled_output()),
            );
        }
        if let Some(output) = self.output.as_mut() {
            output.set_pad_trace(self.output_watch.is_some_and(|end| end > Instant::now()));
        }
        if config.emit && config.profile.virtual_gamepad != GamepadTarget::None {
            let pad = self
                .output
                .as_ref()
                .and_then(|output| output.gamepad_status())
                .context("虚拟手柄输出未建立，映射已暂停")?;
            anyhow::ensure!(
                pad.connected && pad.target == config.profile.virtual_gamepad,
                "虚拟手柄未就绪或类型不匹配，映射已暂停"
            );
        }
        if config.emit && config.auto_hide {
            self.visibility.verify(
                self.output
                    .as_ref()
                    .context("Missing output")?
                    .protected_devices(),
                self.engine.as_ref().unwrap().profile.virtual_gamepad != GamepadTarget::None,
            )?;
        }
        self.status.mapping_paused = false;
        self.status.emitting = config.emit;
        self.reset_feedback()?;
        self.status.output_backend = config.emit.then_some(OutputBackend::HidMaestro);
        self.status.state = if config.emit { "running" } else { "observing" }.into();
        self.status.message = if config.emit {
            "映射运行中"
        } else {
            "正在观察输入，不发送键鼠或手柄信号"
        }
        .into();
        if self.status.ui_navigation {
            self.status.state = "navigating".into();
            self.status.message = "手柄操作界面 · A 确认 · B 返回 · LB/RB 切换区域".into();
        }
        self.calibration_controls = None;
        self.curve_probe = None;
        self.status.revision += 1;
        self.status.buttons.fill(false);
        self.status.axes = [0.0; 6];
        self.status.processed_axes = [0.0; 6];
        self.status.stick_regions = Default::default();
        self.status.pad_region_capture = Default::default();
        self.status.pad_outer_capture = Default::default();
        self.status.pad_inner_capture = Default::default();
        self.status.touches = Default::default();
        let snapshot = if let Some(sdl) = &mut self.sdl {
            if self.status.device.as_ref().is_some_and(motion_core::sdl::steam::native) {
                sdl.configure_steam(config.profile.touchpad.steam.clone(), config.emit)?;
            }
            let snapshot = sdl.start(
                !self.status.ui_navigation,
                config.emit && (config.profile.layer_gyro_enabled() || config.profile.has_sensor_passthrough()),
                config.io_rates.polling_hz,
            );
            if !sdl.is_connected() {
                return self.lost_device();
            }
            snapshot?
        } else {
            Vec::new()
        };
        self.seeding = true;
        for event in snapshot {
            self.input(event, true)?;
        }
        self.seeding = false;
        self.resync_input = false;
        self.measurement_input_interrupted = false;
        self.sync_layer_edges(false)?;
        self.track_pad_shortcut(true);
        if let Some(engine) = &self.engine {
            self.dispatch(engine.frame.clone())?;
        }
        self.last_advance = Instant::now();
        self.pipeline.reset(self.last_advance);
        self.status.stats.performance_window = None;
        self.mapping_clock = TickClock::default();
        if let (Some(output), Some(sdl)) = (&mut self.output, &self.sdl) {
            output.configure(config.io_rates, config.mouse_display_sync, sdl.driver())?;
        }
        if self.parked {
            // Configure establishes the final offline sequence after SDL startup.
            // Do not forward trigger, light or rumble events from the gap.
            if let Some(frame) = self.output.as_mut().and_then(Output::feedback) {
                self.last_game_levels.sequence = frame.sequence;
                self.feedback.suspend(frame.sequence, &config.profile.feedback);
            }
            self.parked = false;
            eprintln!("[ds-life] output_reused revision={}", self.status.revision);
        }
        if let Some(pcm) = pending_pcm {
            self.pcm_route.replace(pcm);
        }
        self.io_clock.reset(self.last_advance);
        self.io_clock
            .set_enabled(config.emit && config.mouse_display_sync);
        Ok(())
    }
    fn acquire_visibility(&mut self, path: &str, gameinput_container: Option<&str>, ids: &[String]) -> bool {
        if !self.parked {
            self.status.state = "preparing_output".into();
            self.status.message = "正在隐藏所选实体手柄并登记引擎读取权限".into();
            self.publish_status();
        }
        match self.visibility.acquire(path, gameinput_container, ids) {
            Ok(Some(status)) => {
                self.status.visibility = status;
                true
            }
            Ok(None) => {
                self.close_input();
                self.status.state = "waiting".into();
                self.status.message = "等待所选实体手柄连接；尚未新增隐藏规则".into();
                self.next_discovery = Instant::now() + Duration::from_secs(2);
                false
            }
            Err(error) => {
                self.fault(format!("自动隐藏未就绪，映射已停止：{error:#}"));
                false
            }
        }
    }
    fn discover(&mut self) -> Result<()> {
        let config = self.config.as_ref().context("Missing configuration")?;
        let path = config.device_path.clone();
        let steam_plugin = config.steam_controller;
        let mode = if self.native_uid.is_some() {
            motion_core::sdl::FlydigiInput::Native
        } else { config.flydigi_input };
        let auto_hide = config.emit && config.auto_hide;
        let ids = config.hide_interfaces.clone();
        let manual = config.hide_target.as_ref().map(|id| format!("pad-group:{id}"));
        let gameinput_hide = auto_hide && manual.is_none() && is_gameinput_path(&path);
        let passthrough = config.emit && config.profile.has_sensor_passthrough();
        let require_gyro = config.emit && (config.profile.layer_gyro_enabled() || passthrough);
        let require_accel =
            config.emit && (passthrough || config.profile.layer_needs_accel());
        // A PnP path can be authorized before SDL opens the pad. GameInput
        // exposes its Windows container only through the live SDL handle.
        if auto_hide && manual.is_none() && !gameinput_hide && !self.acquire_visibility(&path, None, &ids) {
            return Ok(());
        }
        let selected = self
            .connected_input()
            .filter(|device| device.path.eq_ignore_ascii_case(&path))
            .cloned();
        let reuse = selected.is_some();
        let device = if reuse {
            selected
        } else {
            if self.status.device.is_some() {
                self.close_input();
            }
            if self.sdl.is_none() {
                self.sdl = Some(Capture::load(&self.dll, self.io_clock.input_ready.clone())?);
            }
            let devices = self.sdl.as_mut().unwrap().devices()?;
            let device = devices
                .iter()
                .find(|d| d.path.eq_ignore_ascii_case(&path) && usable_input(d))
                .cloned();
            self.publish_devices(devices)?;
            device
        };
        let Some(device) = device else {
            // Keep delayed GameInput callbacks and SDL's 2 s hotplug retry
            // alive across scans. A missed takeover still gets a cold retry.
            let now = Instant::now();
            let since = *self.missing_since.get_or_insert(now);
            if now.duration_since(since) >= DEVICE_SCAN_INTERVAL * 2 {
                self.close_input();
                self.next_discovery = now;
            } else {
                self.next_discovery = now + DEVICE_SCAN_INTERVAL;
            }
            self.status.state = "waiting".into();
            self.status.message = if self.parked {
                "等待原手柄重新连接，虚拟手柄已回中"
            } else { "等待所选手柄重新连接；不会切换到其他接口" }.into();
            return Ok(());
        };
        self.missing_since = None;
        let probing = !reuse && device.apex_input.is_some_and(|a| a.use_native(mode));
        if !probing && passthrough && (!device.gyro || !device.accelerometer) {
            self.fault(IMU_REQUIRES_SENSORS.into());
            return Ok(());
        }
        if !probing && require_gyro && !device.gyro {
            self.close_input();
            self.status.state = "waiting".into();
            self.status.message = "所选接口没有体感，请选择第三方接管的体感接口".into();
            self.next_discovery = Instant::now() + Duration::from_secs(2);
            return Ok(());
        }
        if !probing && require_accel && !device.accelerometer {
            self.close_input();
            self.status.state = "waiting".into();
            self.status.message =
                "当前体感设置需要加速度计，请选择支持的接口或关闭依赖重力的功能".into();
            self.next_discovery = Instant::now() + Duration::from_secs(2);
            return Ok(());
        }
        if let Some(target) = manual.filter(|_| auto_hide) {
            if !self.acquire_visibility(&target, None, &ids) { return Ok(()); }
        }
        if gameinput_hide && !self.acquire_visibility(&path, device.gameinput_container.as_deref(), &ids) {
            return Ok(());
        }
        if !reuse {
            let selected = self.sdl.as_mut().unwrap().select(
                device.id, path, require_gyro || (probing && require_accel), !self.status.ui_navigation, mode, steam_plugin,
            );
            match selected {
                Ok((d, uid)) => {
                    if self.native_uid.is_some() && self.native_uid != uid {
                        self.fault("飞智接收器已切换手柄，请重新选择".into());
                        return Ok(());
                    }
                    self.native_uid = uid;
                    self.status.device = Some(d);
                }
                Err(err) if device.apex_input.is_some() => {
                    self.fault(format!("飞智输入未就绪，请在连接助手检查输入方式。{err:#}"));
                    return Ok(());
                }
                Err(e) => return Err(e),
            }
        }
        if let Err(error) = self.prepare_engine() {
            self.fault(format!("无法初始化输出，已暂停：{error:#}"));
        }
        Ok(())
    }
    fn apply_profile(
        &mut self,
        id: String,
        profile: Profile,
        path: PathBuf,
        preserve_press: bool,
        candidate: Candidate,
    ) -> Result<()> {
        let prepared = candidate.unwrap_or_else(|| Prepared::build(&profile))?;
        let prepare_us = prepared.elapsed_us;
        let began = Instant::now();
        let previous = self.status.revision;
        let result = self.commit_profile(id, profile, path, preserve_press, prepared);
        if result.is_ok() && self.status.revision != previous {
            let commit_us = began.elapsed().as_micros() as u64;
            let h = Arc::make_mut(&mut self.health);
            h.switches += 1;
            h.prepare_us = prepare_us;
            h.commit_us = commit_us;
            h.prepare_max_us = h.prepare_max_us.max(prepare_us);
            h.commit_max_us = h.commit_max_us.max(commit_us);
            if commit_us >= 8000 || prepare_us >= 50000 {
                self.record_health("profile_switch", format!("配置准备 {} ms，交接 {} ms", prepare_us / 1000, commit_us / 1000), false);
            }
        }
        result
    }

    fn commit_profile(&mut self, id: String, profile: Profile, path: PathBuf,
        preserve_press: bool, prepared: Box<Prepared>) -> Result<()> {
        if self.grip_playback.is_some() { bail!("请先停止震动体验，再应用配置。"); }
        if self.status.binding_capture {
            bail!("请先结束映射录入并松开手柄，再应用配置");
        }
        let config = self
            .config
            .as_ref()
            .context("引擎未运行，请先开始映射或观察")?;
        if self.calibration.is_some() {
            bail!("请等待静止校准完成");
        }
        if self.engine.as_ref().is_some_and(Engine::is_measuring) {
            bail!("请先结束或取消转角测量，再应用配置");
        }
        if config.emit && profile.has_sensor_passthrough()
            && self
                .status
                .device
                .as_ref()
                .is_some_and(|device| !device.gyro || !device.accelerometer)
        {
            bail!("{IMU_REQUIRES_SENSORS}");
        }
        if self
            .status
            .device
            .as_ref()
            .is_some_and(|d| config.emit && profile.layer_gyro_enabled() && !d.gyro)
        {
            bail!("当前接口没有体感，请停止并选择支持体感的接口");
        }
        if self.status.device.as_ref().is_some_and(|d| {
            config.emit && profile.layer_needs_accel() && !d.accelerometer
        }) {
            bail!("当前接口没有加速度计，不能应用玩家／世界坐标或倾斜动作");
        }
        if config.profile_id == id
            && self.profile_identity.as_deref() == Some(prepared.identity.as_ref())
        {
            self.status.reload_error = None;
            return Ok(());
        }
        // The attached device may outlive a keyboard/mouse-only profile. Reuse
        // the neutral device when returning to its type within this session.
        let route_changed = config.emit
            && feedback_route(&config.profile, self.status.device.as_ref())
                != feedback_route(&profile, self.status.device.as_ref());
        let recreate = if config.emit {
            match self.output.as_ref().and_then(Output::gamepad_status) {
                Some(pad) => !pad.connected || (profile.virtual_gamepad != GamepadTarget::None
                    && pad.target != profile.virtual_gamepad),
                None => profile.virtual_gamepad != GamepadTarget::None,
            }
        } else {
            config.profile.virtual_gamepad != profile.virtual_gamepad
        };
        anyhow::ensure!(!self.status.mapping_paused || !recreate,
            "Stop or resume mapping before changing the virtual controller type");
        let probe_target = config.emit && (recreate || self.output.is_none());
        if let Some(probe) = self.curve_probe {
            self.cancel_curve_probe(probe.status.session_id)?;
        }
        if probe_target {
            probe_output(profile.virtual_gamepad)?;
        }
        self.finish_precision(true);
        if preserve_press
            && !recreate && !route_changed
            && self.engine.is_some()
            && self.output.is_some()
            && !self.output_paused()
            && !self.status.ui_navigation
        {
            if let Err(error) = self.apply_with_press_handoff(id, profile, path, *prepared) {
                self.fault(format!("配置交接失败，已暂停：{error:#}"));
                return Err(error);
            }
            return Ok(());
        }
        if let Err(error) = self.clear_outputs() {
            let message = format!("切换时无法释放旧输出，已暂停：{error:#}");
            self.fault(message.clone());
            bail!(message);
        }
        if recreate || route_changed {
            if !recreate && self.engine.is_some() {
                if let Some(output) = self.output.as_mut() {
                    if let Err(error) = output.park() {
                        self.fault(format!("输出已暂停：{error:#}"));
                        return Err(error);
                    }
                    self.parked = true;
                }
            }
            if let Err(error) = self.stop_haptics() {
                let message = format!("切换时无法恢复手柄马达，已暂停：{error:#}");
                self.fault(message.clone());
                bail!(message);
            }
            if recreate {
                self.output.take();
                self.parked = false;
            }
            self.status.emitting = false;
        }
        self.profile_identity = Some(prepared.identity.clone());
        self.pending_engine = Some(prepared);
        let config = self.config.as_mut().unwrap();
        config.profile_id = id.clone();
        config.profile = profile;
        config.profile_file = path.clone();
        *self
            .watch
            .lock()
            .map_err(|_| anyhow::anyhow!("Profile watcher unavailable"))? = Some(path);
        self.status.profile_id = Some(id);
        self.status.profile_name = Some(config.profile.name.clone());
        self.status.reload_error = None;
        if self.engine.is_some() {
            if let Err(error) = self.prepare_engine() {
                let message = format!("新配置输出初始化失败，已暂停：{error:#}");
                self.fault(message.clone());
                bail!(message);
            }
        }
        Ok(())
    }
    fn apply_with_press_handoff(
        &mut self,
        id: String,
        profile: Profile,
        path: PathBuf,
        prepared: Prepared,
    ) -> Result<()> {
        let Prepared { engine: mut next, layers, identity, .. } = prepared;
        // Reuse the connected SDL session and its FIFO. Do not drain or reseed
        // from a newer snapshot: a queued release belongs to the old press.
        let uses_gyro = |p: &Profile| p.layer_gyro_enabled() || p.has_sensor_passthrough();
        let config = self.config.as_ref().context("Missing configuration")?;
        if config.profile.touchpad.steam != profile.touchpad.steam
            && self.status.device.as_ref().is_some_and(motion_core::sdl::steam::native) {
            if let Some(sdl) = &self.sdl {sdl.configure_steam(profile.touchpad.steam.clone(),config.emit)?;}
        }
        if config.emit && uses_gyro(&config.profile) != uses_gyro(&profile) {
            if let Some(sdl) = &mut self.sdl {
                sdl.set_sensors(true, uses_gyro(&profile))?;
            }
        }
        let previous =
            motion_core::engine::PressHandoff::new(self.engine.take().context("Missing engine")?);
        let mut blocked = previous.blocked_inputs();
        for handoff in &self.press_handoffs {
            blocked.extend(handoff.blocked_inputs());
        }
        next.inherit_profile_input(previous.previous(), blocked);
        if !previous.is_empty() {
            self.press_handoffs.push(previous);
        }
        self.profile_identity = Some(identity);
        self.engine = Some(next);
        let config = self.config.as_mut().context("Missing configuration")?;
        config.profile_id = id.clone();
        config.profile = profile;
        config.profile_file = path.clone();
        *self
            .watch
            .lock()
            .map_err(|_| anyhow::anyhow!("Profile watcher unavailable"))? = Some(path);
        self.status.profile_id = Some(id);
        self.status.profile_name = Some(config.profile.name.clone());
        self.status.reload_error = None;
        self.calibration_controls = None;
        self.curve_probe = None;
        self.status.revision += 1;
        self.layer_activation = layers;
        self.active_layers.clear();
        self.status.active_layers.clear();
        self.reset_feedback()?;
        if let Some(output) = &mut self.output {
            output.discard_pending_motion()?;
        }
        self.sync_layer_edges(false)?;
        if let Some(engine) = &self.engine {
            self.dispatch(engine.frame.clone())?;
        }
        Ok(())
    }
    fn handle_ready(&mut self, Ready { control, candidate }: Ready) -> Result<bool> {
        match control {
            Control::Closed => {
                self.stop("界面已退出")?;
                return Ok(false);
            }
            Control::Reload { path, result } => {
                let result = *result;
                if self.config.as_ref().is_some_and(|c| c.profile_file == path) {
                    if self.calibration.is_some() || self.status.binding_capture {
                        self.pending_reload = Some(Ready { control: Control::Reload { path, result: Box::new(result) }, candidate });
                        return Ok(true);
                    }
                    let id = self.config.as_ref().unwrap().profile_id.clone();
                    let result = result
                        .map_err(anyhow::Error::msg)
                        .and_then(|p| self.apply_profile(id, p, path, false, candidate));
                    if let Err(error) = result {
                        self.status.reload_error = Some(if self.status.state == "faulted" {
                            format!("热更新后输出已暂停：{error:#}")
                        } else {
                            format!("热更新未应用，保留当前配置：{error:#}")
                        });
                    }
                }
            }
            Control::Request(request) => {
                let watching = matches!(request.command, Command::FlydigiPreview { .. } | Command::WatchSignals | Command::WatchOutput | Command::BluetoothAudio { .. } | Command::TriggerPreview { .. }
                    | Command::StartStickPrecision { .. } | Command::EndStickPrecision { .. });
                let shutdown = matches!(request.command, Command::Shutdown);
                let shortcut_update = matches!(&request.command, Command::SetPadShortcuts { .. } | Command::SetUiBindings { .. });
                let curve_request = matches!(request.command,
                    Command::StartCurveProbe { .. } | Command::StartLinearityTest { .. } | Command::StartCurveSample { .. });
                let status_before_reply = shortcut_update
                    || curve_request
                    || matches!(
                        &request.command,
                        Command::Start { .. }
                            | Command::Apply { .. }
                            | Command::ApplyCursor { .. }
                            | Command::Navigate { .. }
                            | Command::Stop
                            | Command::PauseMapping | Command::ResumeMapping
                            | Command::RecoverVisibility
                            | Command::RecoverDualSense
                            | Command::TrialTurn { .. }
                            | Command::HapticProbe { .. }
                            | Command::SetCalibrationControls { .. }
                            | Command::CancelCurveProbe { .. }
                            | Command::BeginMeasure { .. }
                            | Command::EndMeasure { .. }
                    );
                let mut measurement = None;
                let result = (|| -> Result<()> {
                    let changes_input = matches!(request.command,
                        Command::Navigate { .. } | Command::Calibrate | Command::CalibrateFace { .. }
                        | Command::SetSensorCalibration { .. } | Command::BeginMeasure { .. }
                        | Command::TrialTurn { .. } | Command::EndMeasure { .. } | Command::ResetPose
                    );
                    let interrupts_preview = changes_input || curve_request || matches!(request.command, Command::SetBindingCapture { active:true });
                    if self.flydigi.is_some() && (interrupts_preview || matches!(request.command, Command::Train{..} | Command::Apply{..} | Command::ApplyCursor{..} | Command::HapticProbe{..} | Command::TriggerPreview{..} | Command::BluetoothAudio{..})) { self.end_flydigi()?; }
                    if self.bt_audio.is_some() && (interrupts_preview || matches!(request.command,
                        Command::Train { .. } | Command::HapticProbe { .. } | Command::TriggerPreview { .. }
                    )) { self.bt_audio.take(); }
                    if self.trigger_preview.is_some() && (interrupts_preview || matches!(request.command,
                        Command::Train { .. } | Command::Apply { .. } | Command::ApplyCursor { .. }
                    )) { self.end_trigger_preview(); }
                    if self.grip_playback.is_some() && interrupts_preview { bail!("请先停止震动体验。"); }
                    if self.curve_probe.is_some() && changes_input {
                        bail!("请先结束当前曲线校准。");
                    }
                    match request.command {
                        Command::StartStickPrecision { session, expected_revision, right } =>
                            self.start_precision(session, expected_revision, right),
                        Command::EndStickPrecision { session } => {
                            if self.precision.as_ref().is_some_and(|p| p.id == session) {
                                self.finish_precision(false);
                            }
                            Ok(())
                        }
                        Command::RecordPractice { token, reference } => self.record_practice(token, reference),
                        Command::Train { token, revision, profile } => self.train(token, revision, profile, candidate),
                        Command::WatchOutput => {
                            self.output_watch = Some(Instant::now() + Duration::from_secs(4));
                            if let Some(output) = self.output.as_mut() { output.set_pad_trace(true); }
                            Ok(())
                        }
                        Command::WatchSignals => {
                            self.signals.watch();
                            Ok(())
                        }
                        Command::FlydigiPreview{device_id,expected_revision,session,begin,preview} =>
                            self.flydigi_preview(device_id,expected_revision,session,begin,preview),
                        Command::TriggerPreview {expected_revision, session, begin, preview} =>
                            self.preview_triggers(expected_revision, session, begin, preview),
                        Command::HapticProbe{expected_revision,session,preview}=>self.haptic_probe(expected_revision,session,preview),
                        Command::Start { config } => self.start_prepared(*config, candidate),
                        Command::Navigate { device_path, flydigi_input } => {
                            if self.calibration.is_some()
                                || self.engine.as_ref().is_some_and(Engine::is_measuring)
                            {
                                bail!("请先结束校准或转角测量");
                            }
                            let profile =
                                parse_profile(include_str!("../../../examples/blank.toml"))?;
                            self.start(RunConfig {
                                dualsense_speaker_volume: motion_core::protocol::default_speaker_volume(),
                                flydigi_input,
                                steam_controller: false,
                                profile_id: "__studio_ui__".into(),
                                profile,
                                profile_file: PathBuf::new(),
                                device_path,
                                emit: false,
                                auto_hide: false,
                                hide_target: None,
                                hide_interfaces: vec![],
                                mouse_display_sync: false,
                                io_rates: Default::default(),
                                bias: [0.; 3],
                                sensor_calibration: Default::default(),
                            })?;
                            *self
                                .watch
                                .lock()
                                .map_err(|_| anyhow::anyhow!("Profile watcher unavailable"))? =
                                None;
                            self.status.ui_navigation = true;
                            self.status.profile_id = None;
                            self.status.profile_name = None;
                            Ok(())
                        }
                        Command::Apply {
                            profile_id,
                            profile,
                            profile_file,
                        } => self.apply_profile(profile_id, *profile, profile_file, false, candidate),
                        Command::ApplyCursor {
                            profile_id,
                            profile,
                            profile_file,
                        } => self.apply_profile(profile_id, *profile, profile_file, true, candidate),
                        Command::PauseMapping => self.pause_mapping(),
                        Command::ResumeMapping => {
                            if self.status.mapping_paused {
                                self.status.mapping_paused = false;
                                self.status.message = "等待原手柄重新连接，虚拟手柄已回中".into();
                                self.next_discovery = Instant::now();
                                Ok(())
                            } else {
                                Err(anyhow::anyhow!("Mapping is not paused"))
                            }
                        }
                        Command::Stop => self.stop_mapping("映射已停止，输出已释放"),
                        Command::RecoverDualSense => {
                            anyhow::ensure!(!self.status.emitting || self.status.output_gamepad.as_ref()
                                .is_some_and(|pad| pad.target == GamepadTarget::DualSense),
                                "Stop the current mapping first");
                            self.stop("映射已停止，输出已释放")?;
                            motion_core::dualsense::recover()
                        }
                        Command::Shutdown => self.stop("映射已停止，输出已释放"),
                        Command::PrepareMaintenance => {
                            anyhow::ensure!(!self.config.as_ref().is_some_and(|c| c.emit)
                                && !self.status.emitting && self.grip_playback.is_none(),
                                "请先停止映射和震动体验，再维护驱动。");
                            // Stopping normally keeps the helper warm between sessions.
                            // Release its devices and mutex before elevating maintenance.
                            motion_core::hidmaestro::shutdown()
                        }
                        Command::RecoverVisibility => {
                            if self.config.as_ref().is_some_and(|c| c.emit) {
                                bail!("请先停止映射，再恢复隐藏规则");
                            }
                            self.status.visibility = self.visibility.recover()?;
                            Ok(())
                        }
                        Command::SetBindingCapture { active } => self.set_binding_capture(active),
                        Command::SetCalibrationControls {
                            session_id,
                            expected_revision,
                            active,
                            curve,
                            scan,
                        } => self.set_calibration_controls(session_id, expected_revision, active, curve, scan),
                        Command::StartCurveProbe { session_id, expected_revision, push, percent, travel, laps, align } => {
                            self.start_curve_probe(session_id, expected_revision, push, percent, travel, laps, align)
                        }
                        Command::StartLinearityTest { session_id, expected_revision, push, test } =>
                            self.start_linearity_test(session_id, expected_revision, push, test),
                        Command::StartCurveSample { session_id, expected_revision, push, percent, travel, reverse, target_hwnd, target_pid, expires_ms } =>
                            self.start_curve_sample(session_id, expected_revision, push, percent, travel, reverse,
                                curve_probe::ScanTarget { hwnd: target_hwnd, pid: target_pid, expires_ms }),
                        Command::CancelCurveProbe { session_id } => self.cancel_curve_probe(session_id),
                        Command::SetStopOnDisconnect { enabled } => {
                            self.stop_on_disconnect = enabled;
                            if enabled && self.parked && !self.status.mapping_paused {
                                self.stop("手柄已断开")
                            } else { Ok(()) }
                        }
                        Command::BluetoothAudio { device_id, session, action } => {
                            use motion_core::haptics::bt_audio::{Action, TestSession};
                            let owner = self.bt_audio.as_ref().is_some_and(|s| s.id == session && s.device == device_id);
                            if matches!(action, Action::End) {
                                if owner { self.bt_audio.take(); }
                                return Ok(());
                            }
                            let capture = self.sdl.as_ref().context("Controller disconnected")?;
                            let device = self.connected_input().filter(|d| d.id == device_id).context("Controller changed")?;
                            anyhow::ensure!(session != 0 && matches!(self.status.state.as_str(), "running" | "observing")
                                && !self.status.ui_navigation && !self.status.binding_capture
                                && self.grip_playback.is_none() && self.trigger_preview.is_none()
                                && self.haptics.is_none() && !self.sony_relay.as_ref().is_some_and(|r|r.bluetooth_audio.is_some()),
                                "Stop other controller feedback before testing audio");
                            if matches!(action,Action::Record{..}|Action::Monitor{..}) {
                                anyhow::ensure!(self.status.state == "observing" && !self.status.emitting,
                                    "Observe without mapping before microphone capture");
                            }
                            // A heartbeat racing a failed worker should report the original cause.
                            if owner && matches!(action, Action::Ping) {
                                if let Some(error) = self.bt_audio.as_ref().and_then(|s|s.meter()).and_then(|m|m.error) {
                                    bail!("{error}");
                                }
                            }
                            if !owner || self.bt_audio.as_ref().is_some_and(|s|s.finished()) {
                                anyhow::ensure!(matches!(action,Action::Monitor{..}|Action::Record{..}|Action::Play{clip:false,..}),"Audio session expired");
                                let gate = capture.audio_gate();
                                let device = device.clone();
                                self.bt_audio.take();
                                self.bt_audio = Some(TestSession::open(session,&device,gate)?);
                            }
                            self.bt_audio.as_ref().unwrap().request(action)
                        }
                        Command::SetControllerAudio { device_id, output, volume } => {
                            let capture = self.sdl.as_ref().context("Controller disconnected")?;
                            anyhow::ensure!(matches!(self.status.state.as_str(), "running" | "observing")
                                && capture.is_connected() && self.status.device.as_ref().is_some_and(|device|
                                    device.id == device_id && device.origin == motion_core::sdl::InputOrigin::Physical
                                    && motion_core::dualsense_relay::supports_triggers(device)),
                                "Select a physical DualSense");
                            capture.set_controller_audio(output.report(volume)?)?;
                            if let (motion_core::dualsense_relay::AudioOutput::Speaker, Some(config)) =
                                (output, self.config.as_mut())
                            {
                                config.dualsense_speaker_volume = volume;
                            }
                            Ok(())
                        }
                        Command::SetControllerLights { lights } => {
                            anyhow::ensure!(lights.valid(), "Invalid controller lights");
                            self.lights = lights;
                            self.next_lights = Instant::now();
                            Ok(())
                        }
                        Command::SetUiBindings { bindings } => {
                            bindings.validate()?;
                            motion_core::output::STOP_FUNCTION.store(bindings.stop_function, std::sync::atomic::Ordering::Relaxed);
                            self.navigation.bindings = bindings;
                            self.navigation.update(&self.status.buttons, &self.status.axes, true);
                            self.status.navigation_held = self.navigation.held.clone();
                            Ok(())
                        }
                        Command::SetPadShortcuts { bindings } => self.set_pad_shortcuts(bindings),
                        Command::Scan => self.scan(),
                        Command::Calibrate => {
                            if self.status.binding_capture {
                                bail!("请先结束映射录入");
                            }
                            if self.engine.is_none()
                                || self.calibration.is_some()
                                || self.engine.as_ref().is_some_and(Engine::is_measuring)
                                || !self.status.device.as_ref().is_some_and(|d| d.gyro)
                            {
                                Err(anyhow::anyhow!("请先选择体感手柄并开始观察或映射"))
                            } else {
                                self.clear_outputs_or_fault()?;
                                self.engine.as_mut().unwrap().reset();
                                self.calibration = Some(Calibration::new());
                                self.status.state = "calibrating".into();
                                self.status.message =
                                    "请把手柄平放，2 秒后开始采样；此时输出已暂停".into();
                                self.status.emitting = false;
                                Ok(())
                            }
                        }
                        Command::CalibrateFace { axis, positive } => {
                            if self.status.binding_capture {
                                bail!("请先结束映射录入");
                            }
                            let c = Calibration::face(axis, positive)?;
                            if self.calibration.is_some()
                                || self.engine.as_ref().is_some_and(Engine::is_measuring)
                                || !self
                                    .status
                                    .device
                                    .as_ref()
                                    .is_some_and(|d| d.gyro && d.accelerometer)
                                || self.engine.is_none()
                            {
                                Err(anyhow::anyhow!(
                                    "请先连接带加速度计的体感接口，并等待当前校准完成"
                                ))
                            } else {
                                self.clear_outputs_or_fault()?;
                                self.engine.as_mut().unwrap().reset();
                                self.calibration = Some(c);
                                self.status.state = "calibrating".into();
                                self.status.emitting = false;
                                self.status.message = format!(
                                    "六面校准：将 {}{} 轴朝上并放稳，2 秒后开始采样",
                                    if positive { "+" } else { "−" },
                                    ["X（右握把）", "Y（手柄正面）", "Z（朝向身体）"][axis]
                                );
                                Ok(())
                            }
                        }
                        Command::SetSensorCalibration { calibration } => {
                            calibration.validate()?;
                            if self.status.binding_capture {
                                bail!("请先结束映射录入");
                            }
                            if self.calibration.is_some()
                                || self.engine.as_ref().is_some_and(Engine::is_measuring)
                            {
                                Err(anyhow::anyhow!("请先结束当前校准或转角测量"))
                            } else {
                                if self.config.is_none() {
                                    bail!("请先开始观察或映射");
                                }
                                self.clear_outputs_or_fault()?;
                                let config = self.config.as_mut().unwrap();
                                config.sensor_calibration = (*calibration).clone();
                                let event = Event::Calibration {
                                    device_path: config.device_path.clone(),
                                    bias: config.bias,
                                    sensor: *calibration,
                                };
                                let prepare = if self.engine.is_some() {
                                    self.prepare_engine()
                                } else {
                                    Ok(())
                                };
                                let result = prepare.and_then(|()| self.publisher.reliable(event));
                                if let Err(error) = &result {
                                    self.fault(format!("应用设备校准失败，输出已暂停：{error:#}"));
                                }
                                result
                            }
                        }
                        Command::TrialTurn {
                            scale,
                            output,
                            expected_revision,
                        } => {
                            if expected_revision != self.status.revision {
                                bail!("校准所用的映射已改变，请重新打开校准悬浮窗。");
                            }
                            if self.calibration.is_some()
                                || !self.status.emitting
                                || self.status.binding_capture
                                || self.resync_input
                                || self.status.device.is_none()
                            {
                                bail!("试转需要先保存配置并启用映射输出");
                            }
                            if !self.active_layers.is_empty() {
                                bail!("请松开配置层按键，切回基础层后再校准。");
                            }
                            self.engine
                                .as_mut()
                                .context("引擎未运行")?
                                .begin_trial_turn(scale, output)?;
                            self.clear_outputs_or_fault()?;
                            self.status.motion =
                                self.engine.as_ref().unwrap().motion.telemetry.clone();
                            Ok(())
                        }
                        Command::BeginMeasure {
                            axis,
                            scale,
                            expected_revision,
                        } => {
                            if expected_revision.is_some_and(|rev| rev != self.status.revision) {
                                bail!("校准所用的映射已改变，请重新打开校准悬浮窗。");
                            }
                            if self.calibration.is_some()
                                || !self.status.emitting
                                || !self
                                    .status
                                    .device
                                    .as_ref()
                                    .is_some_and(|device| device.gyro)
                            {
                                bail!("转角测量需要先保存配置并启用映射输出");
                            }
                            if self.resync_input {
                                bail!("正在恢复手柄输入，请稍后重新开始转角测量");
                            }
                            if !self.active_layers.is_empty() {
                                bail!("请松开配置层按键，切回基础层后再校准。");
                            }
                            self.engine
                                .as_mut()
                                .context("引擎未运行")?
                                .begin_measurement_at_scale(&axis, scale)?;
                            self.clear_outputs_or_fault()?;
                            self.status.motion =
                                self.engine.as_ref().unwrap().motion.telemetry.clone();
                            self.publish_status();
                            Ok(())
                        }
                        Command::EndMeasure { expected_revision } => {
                            if expected_revision.is_some_and(|rev| rev != self.status.revision) {
                                bail!("校准所用的映射已改变，请重新打开校准悬浮窗。");
                            }
                            if let Some(engine) = &mut self.engine {
                                measurement = engine.end_measurement();
                                self.status.motion = engine.motion.telemetry.clone();
                            }
                            if measurement.is_some() {
                                self.clear_outputs_or_fault()?;
                                self.measurement_input_interrupted = false;
                                if !self.resync_input {
                                    self.sync_layers()?;
                                }
                            }
                            self.publish_status();
                            Ok(())
                        }
                        Command::ResetPose => {
                            self.clear_outputs_or_fault()?;
                            if let Some(engine) = &mut self.engine {
                                engine.reset_pose();
                            }
                            Ok(())
                        }
                        Command::ResetFilters => {
                            let engine = self.engine.as_mut().context("引擎未运行")?;
                            engine.motion.custom_filters.reset();
                            engine.frame.mouse_delta = [0.; 2];
                            Ok(())
                        }
                    }
                })();
                if !shortcut_update && !watching {
                    self.track_pad_shortcut(true);
                }
                if status_before_reply {
                    // The caller may use the selected device or rule indices
                    // from this status as soon as it receives the reply.
                    self.publisher.reliable(Event::Status {
                        status: Box::new(self.status_snapshot()),
                    })?;
                }
                self.publisher.reliable(Event::Reply {
                    id: request.id,
                    ok: result.is_ok(),
                    error: result.err().map(|e| format!("{e:#}")),
                    measurement,
                })?;
                if !status_before_reply && !watching {
                    self.publish_status();
                }
                if shutdown {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }
    fn lost_device(&mut self) -> Result<()> {
        self.suspend_input(false)
    }

    fn pause_mapping(&mut self) -> Result<()> {
        anyhow::ensure!(self.status.emitting && self.status.state == "running"
            && !self.output_paused() && !self.status.ui_navigation
            && self.calibration_controls.is_none() && self.training.is_none()
            && !self.engine.as_ref().is_some_and(Engine::is_measuring)
            && self.gamepad_output_configured()
            && self.output.as_ref().and_then(Output::gamepad_status).is_some_and(|pad| pad.connected)
            && self.config.as_ref().is_some_and(|c| !c.device_path.to_ascii_lowercase().starts_with("xinput#")),
            "Mapping cannot be paused in this state");
        if let Err(error) = self.suspend_input(true) {
            self.fault(format!("输出已暂停：{error:#}"));
            return Err(error);
        }
        Ok(())
    }

    fn suspend_input(&mut self, manual: bool) -> Result<()> {
        if !manual {
            self.record_health("device_lost", "SDL input disconnected", false);
            eprintln!("[ds-life] input_lost revision={} reconnects={}", self.status.revision, self.status.reconnects);
        }
        self.pipeline = Default::default();
        self.status.stats.performance_window = None;
        self.finish_precision(true);
        self.input_watermark = None;
        self.deferred_event = None;
        self.last_output_flush = None;
        if self.status.ui_navigation || self.config.is_none() || (!manual && self.stop_on_disconnect && self.config.as_ref().is_some_and(|c| c.emit)) {
            self.stop("手柄已断开")?;
            self.next_discovery = Instant::now();
            self.publish_status();
            return Ok(());
        }
        self.layer_activation = Default::default();
        self.active_layers.clear();
        self.status.active_layers.clear();
        self.capture_until = None;
        self.capture_releasing = false;
        self.status.binding_capture = false;
        // SDL's XInput fallback uses a slot name rather than a device path.
        if self.config.as_ref().is_some_and(|config| {
            config
                .device_path
                .to_ascii_lowercase()
                .starts_with("xinput#")
        }) {
            self.stop("XInput 接口已断开，请重新选择手柄")?;
            self.publish_status();
            return Ok(());
        }
        let retain = self.config.as_ref().is_some_and(|c| c.emit)
            && self.output.as_ref().and_then(Output::gamepad_status).is_some_and(|pad| pad.connected);
        self.close_output_impl(!manual, retain)?;
        if self.parked {
            eprintln!("[ds-life] output_parked manual={manual} revision={}", self.status.revision);
        }
        let haptic_cleanup = self
            .feedback
            .status
            .haptics
            .as_ref()
            .and_then(|s| s.error.clone());
        self.calibration.take();
        self.pending_reload = None;
        self.engine.take();
        self.close_input();
        self.status.state = "waiting".into();
        self.status.processed_axes = [0.0; 6];
        self.status.stick_regions = Default::default();
        self.status.pad_region_capture = Default::default();
        self.status.pad_outer_capture = Default::default();
        self.status.pad_inner_capture = Default::default();
        self.status.mapping_paused = manual;
        if !manual { self.status.reconnects += 1; }
        self.navigation.reset();
        self.status.navigation_events.clear();
        self.status.navigation_held.clear();
        self.reset_pad_shortcut_events();
        self.status.input_chord.clear();
        self.status.motion = Default::default();
        self.status.calibration_progress = 0.0;
        self.status.message = if manual {
            "映射已暂停，虚拟手柄保持连接"
        } else if self.parked {
            "等待原手柄重新连接，虚拟手柄已回中"
        } else { "手柄已断开，已释放输出，正在等待原接口" }.into();
        if let Some(error) = haptic_cleanup {
            self.status
                .message
                .push_str(&format!("; output cleanup unconfirmed: {error:#}"));
        }
        self.next_discovery = Instant::now() + Duration::from_millis(500);
        self.publish_status();
        Ok(())
    }
    fn set_calibration_controls(
        &mut self,
        session_id: CalibrationSessionId,
        expected_revision: u64,
        active: bool,
        curve: bool,
        scan: bool,
    ) -> Result<()> {
        if active {
            anyhow::ensure!(
                (!scan || curve)
                    && self.status.revision == expected_revision
                    && self.status.emitting
                    && self.status.state == "running"
                    && !self.output_paused()
                    && self.connected_input().is_some_and(|device| device.origin != InputOrigin::Virtual),
                "校准所用的映射已改变，请重新打开校准悬浮窗。"
            );
            if let Some(controls) = &self.calibration_controls {
                anyhow::ensure!(controls.session_id == session_id, "请先关闭另一份配置的校准悬浮窗。");
            } else {
                if curve {
                    self.reserve_curve(session_id, scan)?;
                }
                self.calibration_controls = Some(CalibrationControls {
                    session_id,
                    armed_ns: self.sdl.as_ref().map(Capture::now_ns).context("引擎未运行")?,
                });
            }
        } else if self.calibration_controls.as_ref().is_some_and(|c| c.session_id == session_id) {
            self.release_curve(session_id)?;
            self.calibration_controls = None;
        }
        Ok(())
    }

    fn send_calibration_button(
        &self,
        session_id: CalibrationSessionId,
        button: CalibrationButton,
    ) -> Result<()> {
        if self.curve_probe.is_some() {
            // A pad press may immediately follow recentering, before the next UI tick.
            self.publisher.reliable(Event::Status {
                status: Box::new(self.status_snapshot()),
            })?;
        }
        self.publisher.reliable(Event::CalibrationButton { session_id, button })
    }

    fn consume_calibration_button(
        &mut self,
        event: &InputEvent,
        from_snapshot: bool,
    ) -> Result<bool> {
        let InputEvent::Button { time, index, down } = *event else {
            return Ok(false);
        };
        // A press belongs to the same consumer through its release, even if the
        // overlay opens or closes, or its save operation reseeds the engine.
        if self.consumed_calibration_buttons.contains(&index) {
            if !down {
                self.consumed_calibration_buttons.remove(&index);
            }
            return Ok(true);
        }
        let Some(controls) = &self.calibration_controls else {
            return Ok(false);
        };
        let button = match motion_core::profile::BUTTONS.get(usize::from(index)).copied() {
            Some("south") => CalibrationButton::Measure,
            Some("north") => CalibrationButton::Apply,
            Some("dpad_left") => CalibrationButton::Less,
            Some("dpad_right") => CalibrationButton::More,
            Some("west") => CalibrationButton::Mode,
            Some("east") => CalibrationButton::Back,
            Some("dpad_up") if self.curve_probe.is_some() => CalibrationButton::Prev,
            Some("dpad_down") if self.curve_probe.is_some() => CalibrationButton::Next,
            Some("left_shoulder") if self.curve_probe.is_some() => CalibrationButton::Laps,
            Some("right_shoulder") if self.curve_probe.is_some() => CalibrationButton::Reset,
            _ => return Ok(false),
        };
        if self.status.buttons.get(usize::from(index)) == Some(&true) {
            return Ok(false);
        }
        if down {
            self.consumed_calibration_buttons.insert(index);
            if !from_snapshot && time.host_ns >= controls.armed_ns {
                let session_id = controls.session_id;
                if self.curve_probe.is_some_and(|p| p.deadline.is_some() || p.scan) {
                    if button == CalibrationButton::Back {
                        self.cancel_curve_probe(session_id)?;
                        self.publish_status();
                    }
                    return Ok(true);
                }
                self.send_calibration_button(session_id, button)?;
            }
        }
        Ok(true)
    }

    fn input(&mut self, event: InputEvent, from_snapshot: bool) -> Result<()> {
        self.input_component(event, from_snapshot, false)
    }
    fn input_component(&mut self, event: InputEvent, from_snapshot: bool, first_axis: bool) -> Result<()> {
        if self.consume_calibration_button(&event, from_snapshot)? {
            return Ok(());
        }
        if !self.press_handoffs.is_empty()
            && matches!(
                event,
                InputEvent::Button { .. } | InputEvent::Axis { .. } | InputEvent::Touch { .. }
            )
        {
            for handoff in &mut self.press_handoffs {
                handoff.process(&event);
            }
            self.press_handoffs.retain(|handoff| !handoff.is_empty());
            if let Some(engine) = &mut self.engine {
                let blocked = self
                    .press_handoffs
                    .iter()
                    .flat_map(|handoff| handoff.blocked_inputs())
                    .collect();
                engine.set_handoff_blocked(blocked);
            }
        }

        if matches!(event, InputEvent::Disconnected { .. }) {
            return self.lost_device();
        }
        let previous_serial = self.status.input_serial;
        let controls_event = matches!(
            &event,
            InputEvent::Button { .. } | InputEvent::Axis { .. } | InputEvent::Touch { .. }
        );
        match event {
            InputEvent::Button { index, down, time } => {
                if let Some(button) = self.status.buttons.get_mut(index as usize) {
                    if *button != down && self.status.emitting {
                        if let Some(output) = &mut self.output {
                            output.record_pad_input(
                                index,
                                down,
                                (!from_snapshot).then_some(time.host_ns),
                            );
                        }
                    }
                    if down && !*button && !from_snapshot {
                        self.status.press_parity ^= 1u64 << index;
                        self.status.last_input = motion_core::profile::BUTTONS
                            .get(index as usize)
                            .map(|s| s.to_string());
                        self.status.input_serial += 1;
                    }
                    *button = down;
                }
                // Only the physical edge completing a pair may issue an intent.
                // Snapshots, repeats and held buttons across Stop cannot retrigger it.
                if self.status.input_serial != previous_serial && !self.seeding
                    && !self.output_paused() && !self.status.ui_navigation
                    && !self.engine.as_ref().is_some_and(Engine::is_measuring)
                {
                    let ui = &self.navigation.bindings;
                    let start = !self.status.emitting;
                    let pair = match self.status.state.as_str() {
                        "idle" | "observing" if start => ui.start_pad,
                        "running" if !start => ui.stop_pad,
                        _ => None,
                    };
                    if pair.is_some_and(|keys| keys.contains(&index)
                        && keys.iter().all(|&i| self.status.buttons.get(i as usize) == Some(&true))) {
                        self.status.mapping_shortcut_start = start;
                        self.status.mapping_shortcut_serial += 1;
                    }
                }
            }
            InputEvent::Axis { index, value, .. } => {
                if let Some(axis) = self.status.axes.get_mut(index as usize) {
                    let next = value as f32 / if value < 0 { 32768.0 } else { 32767.0 };
                    if !from_snapshot
                        && (if index < 4 { next.abs() } else { next.max(0.) }) > 0.6
                        && (axis.abs() <= 0.6 || axis.signum() != next.signum())
                    {
                        if index >= 4 {
                            self.status.press_parity ^= 1u64 << (motion_core::profile::BUTTONS.len() + index as usize - 4);
                        }
                        let input = match (index, next > 0.0) {
                            (0, false) => "left_stick_left",
                            (0, true) => "left_stick_right",
                            (1, false) => "left_stick_up",
                            (1, true) => "left_stick_down",
                            (2, false) => "right_stick_left",
                            (2, true) => "right_stick_right",
                            (3, false) => "right_stick_up",
                            (3, true) => "right_stick_down",
                            (4, _) => "left_trigger",
                            _ => "right_trigger",
                        };
                        self.status.last_input = Some(input.into());
                        self.status.input_serial += 1;
                    }
                    *axis = next;
                }
            }
            InputEvent::Gyro { value, .. } => {
                if value.iter().all(|v| v.is_finite()) {
                    self.status.gyro = value.map(f32::to_degrees);
                }
                if let Some(calibration) = &mut self.calibration {
                    calibration.sample(value);
                }
            }
            InputEvent::Accel { value, .. } => {
                if let Some(c) = &mut self.calibration {
                    c.sample_accel(value);
                }
            }
            InputEvent::Touch {
                pad,
                finger,
                active,
                x,
                y,
                pressure,
                ..
            } if !active
                || (x.is_finite()
                    && y.is_finite()
                    && (0.0..=1.).contains(&x)
                    && (0.0..=1.).contains(&y)) =>
            {
                let split = self
                    .status
                    .device
                    .as_ref()
                    .is_some_and(|device| device.touchpads >= 2);
                let before = motion_core::touchpad::fields(&self.status.touches, split);
                if let Some(slot) = self
                    .status
                    .touches
                    .get_mut(usize::from(pad))
                    .and_then(|p| p.get_mut(usize::from(finger)))
                {
                    *slot = motion_core::touchpad::TouchContact {
                        active,
                        x: if active { x } else { 0. },
                        y: if active { y } else { 0. },
                        pressure: if active && pressure.is_finite() { pressure.clamp(0., 1.) } else { 0. },
                    };
                    let after = motion_core::touchpad::fields(&self.status.touches, split);
                    for (i, (before, after)) in before.into_iter().zip(after).enumerate() {
                        if after.active && !before.active && !from_snapshot {
                            self.status.last_input = Some(format!("touch{}", i + 1));
                            self.status.input_serial += 1;
                        }
                    }
                }
            }
            _ => {}
        }
        if self.status.input_serial != previous_serial {
            self.status.input_chord =
                motion_core::profile::pressed_inputs(&self.status.buttons, &self.status.axes, 0.6);
            for (i, contact) in motion_core::touchpad::fields(
                &self.status.touches,
                self.status
                    .device
                    .as_ref()
                    .is_some_and(|d| d.touchpads >= 2),
            )
            .into_iter()
            .enumerate()
            {
                if contact.active {
                    self.status.input_chord.push(format!("touch{}", i + 1));
                }
            }
        }
        if !first_axis && !from_snapshot {
            if let (Some(session), InputEvent::Axis { index: index @ 0..=3, time, .. }) = (&mut self.precision, &event) {
                session.physical(*index, &self.status.axes, time.host_ns);
            }
        }
        if first_axis {
            if let (Some(engine), InputEvent::Axis { index, value, time }) = (&mut self.engine, &event) {
                if let Some(session) = &mut self.training {
                    session.stage(*index, *value, time.host_ns);
                }
                engine.stage_stick_axis(*index, *value, time.host_ns);
                self.status.stats.capture.stick_pairs += 1;
                return Ok(());
            }
        }
        if controls_event {
            self.navigation
                .update(&self.status.buttons, &self.status.axes, from_snapshot);
            if self.status.navigation_serial != self.navigation.serial
                || self.status.navigation_held != self.navigation.held
            {
                self.status.navigation_serial = self.navigation.serial;
                self.status.navigation_events = self.navigation.events.clone();
                self.status.navigation_held = self.navigation.held.clone();
            }
        }
        if self.status.binding_capture {
            if controls_event {
                let previous = self.base_stick_positions();
                if let Some(engine) = &mut self.engine {
                    // Update native physical inputs while the output lease is paused.
                    engine.process_snapshot(&event);
                }
                self.track_pad_shortcut(from_snapshot);
                let non_stick_press = self.status.input_serial != previous_serial
                    && !matches!(event, InputEvent::Axis { index: 0..=3, .. });
                if !from_snapshot {
                    self.capture_stick_zones(previous, non_stick_press);
                }
            }
            return Ok(());
        }
        if let Some(probe) = self.curve_probe {
            if let InputEvent::Axis { time, index, .. } = event {
                if matches!(index, 2 | 3) || (probe.scan && index < 2) {
                    self.curve_axis(time.host_ns, from_snapshot)?;
                }
            }
            return Ok(());
        }
        if !from_snapshot && self.status.state == "observing" && !self.status.ui_navigation {
            if let Some(session) = &mut self.training {
                session.sample(&event);
            }
        }
        let probing = self.grip_playback.is_some() || self.trigger_preview.is_some();
        if let Some(engine) = &mut self.engine {
            let integrated = engine.clock.stats.integrated;
            if from_snapshot || probing {
                engine.process_snapshot(&event)
            } else {
                engine.process(&event)
            };
            if matches!(event, InputEvent::Gyro { .. }) && engine.clock.stats.integrated > integrated {
                self.signals.integrated(engine.clock.uses_batch_clock());
            }
        }
        if controls_event && !probing {
            self.track_pad_shortcut(from_snapshot);
        }
        if controls_event && !from_snapshot && !probing {
            self.sync_layers()?;
        }
        if !self.output_paused() && !self.seeding {
            self.dispatch_current(true)?;
        }
        Ok(())
    }
    fn set_pad_shortcuts(&mut self, bindings: Vec<PadShortcut>) -> Result<()> {
        if self.status.pad_shortcuts != bindings {
            let rules: Vec<_> = bindings
                .iter()
                .map(|binding| ShortcutRule {
                    trigger: ShortcutTrigger::Gamepad {
                        input: binding.input.clone(),
                    },
                    target: binding.target.clone(),
                    return_on_repeat: true,
                })
                .collect();
            validate_shortcut_rules(&rules)?;
            self.pad_shortcut_edges.clear();
            self.pad_shortcut_edges
                .resize_with(bindings.len(), PadShortcutEdges::default);
            self.status.pad_shortcuts = bindings;
            self.track_pad_shortcut(true);
        }
        Ok(())
    }

    fn reset_pad_shortcut_events(&mut self) {
        self.status.pad_shortcut_baseline = self.status.pad_shortcut_serial;
        self.status.pad_shortcut_events.clear();
    }

    fn base_stick_positions(&self) -> [StickPosition; 2] {
        self.engine.as_ref().map(Engine::base_stick_positions).unwrap_or_default()
    }

    fn capture_stick_zones(&mut self, previous: [StickPosition; 2], non_stick_press: bool) {
        use motion_core::profile::StickRegion::{Center, Inner, Outer};
        let positions = self.base_stick_positions();
        let entered_region = previous.iter().zip(positions).any(|(old, new)| {
            old.region != new.region
                && (new.region == Outer || (old.region == Center && new.region == Inner))
        });
        let entered_sector = previous.iter().zip(positions).any(|(old, new)| {
            new.outer_sector.is_some() && old.outer_sector != new.outer_sector
        });
        let entered_inner = previous.iter().zip(positions).any(|(old, new)| {
            new.inner_sector.is_some() && old.inner_sector != new.inner_sector
        });
        if !entered_region && !entered_sector && !entered_inner && !non_stick_press {
            return;
        }
        let mut held = pressed_inputs(&self.status.buttons, &self.status.axes, 0.6);
        held.retain(|pin| !motion_core::profile::DIRECTIONS.contains(&pin.as_str()));
        let touch = self.shortcut_touch_inputs();
        let record = |capture: &mut PadRegionCapture, zones: [Option<&str>; 2], keep_longer: bool| {
            let chord: Vec<_> = held.iter().cloned()
                .chain(zones.into_iter().chain(touch).flatten().map(String::from))
                .collect();
            if !chord.is_empty() && (!keep_longer || chord.len() >= capture.chord.len()) {
                capture.serial += 1;
                capture.chord = chord;
            }
        };
        if entered_region || non_stick_press {
            let regions = [positions[0].region.input(0), positions[1].region.input(1)];
            record(&mut self.status.pad_region_capture, regions, false);
        }
        let inner = positions.map(|position| position.inner_sector);
        if entered_inner || (non_stick_press && inner.iter().any(Option::is_some)) {
            let continuing = previous.iter().any(|position| position.inner_sector.is_some());
            record(&mut self.status.pad_inner_capture, inner, continuing);
        }
        let sectors = positions.map(|position| position.outer_sector);
        if entered_sector || (non_stick_press && sectors.iter().any(Option::is_some)) {
            // A shorter chord during release can arrive before the UI sees the peak.
            let continuing = previous.iter().any(|position| position.outer_sector.is_some());
            record(&mut self.status.pad_outer_capture, sectors, continuing);
        }
    }

    fn track_pad_shortcut(&mut self, baseline: bool) {
        let [left, right] = self.base_stick_positions();
        self.status.stick_regions = [left.region, right.region];
        if baseline {
            self.reset_pad_shortcut_events();
        }
        if self.status.pad_shortcuts.is_empty() {
            return;
        }
        let zoned = self.engine.as_ref().filter(|engine| engine.routed_touch());
        let [touch1, touch2] = if zoned.is_some() { [None; 2] } else { self.shortcut_touch_inputs() };
        let [lt_soft, lt_full, rt_soft, rt_full] = self
            .engine
            .as_ref()
            .map(Engine::base_trigger_inputs)
            .unwrap_or_default();
        let extra = [
            left.region.input(0), right.region.input(1), left.sector(), right.sector(),
            touch1, touch2, lt_soft, lt_full, rt_soft, rt_full,
        ];
        let enabled = matches!(self.status.state.as_str(), "running" | "observing")
            && !self.status.ui_navigation
            && !self.output_paused()
            && !self.seeding
            && !self.engine.as_ref().is_some_and(Engine::is_measuring);
        let axes = self.engine.as_ref().map(Engine::processed_axes).unwrap_or_default();
        let held = |threshold| {
            let mut inputs = pressed_input_names(&self.status.buttons, &axes, threshold)
                .collect::<smallvec::SmallVec<[&'static str; 32]>>();
            if let Some(engine) = zoned {
                let split = self.status.device.as_ref().is_some_and(|d| d.touchpads >= 2);
                inputs.retain(|pin| *pin != "touchpad" && !(split && *pin == "misc2"));
                inputs.extend(motion_core::touchpad::zones::PINS.into_iter()
                    .chain(motion_core::touchpad::SWIPE_PINS)
                    .chain(motion_core::touchpad::steam::PINS)
                    .chain(["touch1", "touch2", "touchpad", "misc2"])
                    .filter(|pin| engine.input_value(pin) > threshold));
            }
            inputs
        };
        let pressed = held(0.6);
        let retained = held(0.5);
        let mut matched = None;
        for (index, (edge, binding)) in self
            .pad_shortcut_edges
            .iter_mut()
            .zip(&self.status.pad_shortcuts)
            .enumerate()
        {
            if edge.update_with_held(
                Some(binding),
                &pressed,
                &retained,
                &extra,
                enabled,
                baseline,
            ) {
                // A longer chord wins first, then a sector over its whole ring.
                // Equally specific rules keep their saved order.
                let specificity = (
                    binding.input.split('+').count(),
                    binding.input.split('+').filter(|pin| pin.contains("_stick_outer_") || pin.contains("_stick_inner_")).count(),
                );
                if matched.is_none_or(|(_, best)| specificity > best) {
                    matched = Some((index, specificity));
                }
            }
        }
        if let Some((index, _)) = matched {
            self.status.pad_shortcut_serial = self.status.pad_shortcut_serial.saturating_add(1);
            let events = &mut self.status.pad_shortcut_events;
            if events.len() == PAD_SHORTCUT_EVENT_LIMIT {
                events.remove(0);
            }
            events.push(PadShortcutEvent {
                serial: self.status.pad_shortcut_serial,
                index,
            });
        }
    }

    fn shortcut_touch_inputs(&self) -> [Option<&'static str>; 2] {
        let split = self
            .status
            .device
            .as_ref()
            .is_some_and(|device| device.touchpads >= 2);
        let contacts = motion_core::touchpad::fields(&self.status.touches, split);
        [
            contacts[0].active.then_some("touch1"),
            contacts[1].active.then_some("touch2"),
        ]
    }
    fn reset_layer_activation(&mut self) -> Result<()> {
        self.layer_activation.reset_input();
        if !self.active_layers.is_empty() {
            if let (Some(engine), Some(config)) = (&mut self.engine, &self.config) {
                if !engine.is_measuring() {
                    self.layer_activation.apply(&config.profile, &[], engine)?;
                }
            }
        }
        self.active_layers.clear();
        self.status.active_layers.clear();
        Ok(())
    }
    fn sync_layers(&mut self) -> Result<bool> {
        self.sync_layer_edges(true)
    }
    fn sync_layer_edges(&mut self, allow_edges: bool) -> Result<bool> {
        let Some(config) = self.config.as_ref() else {
            return Ok(false);
        };
        if config.profile.layers.is_empty() && self.active_layers.is_empty() {
            return Ok(false);
        }
        if self.engine.is_none() || self.engine.as_ref().is_some_and(Engine::is_measuring) {
            return Ok(false);
        }
        let engine = self.engine.as_ref().unwrap();
        let active =
            self.layer_activation
                .update_at(&config.profile, allow_edges, engine.layer_time_ns(), |input, pressed| {
                    engine.layer_input_value(input, &config.profile, pressed)
                });
        if active == self.active_layers {
            return Ok(false);
        }
        let active = active.to_vec();
        let feedback_changed = self.layer_activation.apply(&config.profile, &active, self.engine.as_mut().unwrap())?;
        self.status.active_layers = active
            .iter()
            .map(|i| config.profile.layers[*i].name.clone())
            .collect();
        self.active_layers = active;
        let cue = self.layer_activation.change_cue;
        if feedback_changed {
            self.reset_feedback()?;
        }
        if allow_edges && self.status.emitting && !self.output_paused() {
            if let Some(engine) = &mut self.engine {
                if !cue.haptic.off() { engine.pending_haptic = cue.haptic; }
            }
            if cue.show_name {
                let _ = self.publisher.0.try_send(Event::LayerNotice { name: self.status.active_layers.last().cloned() });
            }
        }
        // Dispatcher diffs desired state: a shared ADS key remains held.
        self.publish_status();
        Ok(true)
    }
    fn set_binding_capture(&mut self, active: bool) -> Result<()> {
        if active {
            if self.calibration_controls.is_some()
                || self.curve_probe.is_some()
                || self.calibration.is_some()
                || self.engine.as_ref().is_some_and(Engine::is_measuring)
            {
                bail!("请先结束校准或转角测量");
            }
            if !self.status.binding_capture {
                if let Err(error) = self.clear_outputs() {
                    let message = format!("录入前无法释放输出：{error:#}");
                    self.fault(message.clone());
                    bail!(message);
                }
                self.reset_layer_activation()?;
                self.status.pad_region_capture = Default::default();
                self.status.pad_outer_capture = Default::default();
                self.status.pad_inner_capture = Default::default();
                if let Some(engine) = &mut self.engine {
                    engine.reset();
                    if self.sdl.is_some() {
                        Self::seed_controls(engine, &self.status);
                    }
                    self.status.stick_regions = engine.base_stick_positions().map(|position| position.region);
                }
            }
            self.capture_until = Some(Instant::now() + Duration::from_secs(5));
            self.capture_releasing = false;
            self.status.binding_capture = true;
            self.status.emitting = false;
            self.status.state = "capturing".into();
            self.status.message = "正在录入映射；游戏输出和自动切换已暂停，手柄保持连接".into();
        } else if self.status.binding_capture {
            self.capture_until = None;
            self.capture_releasing = true;
            self.status.state = "capture_release".into();
            self.status.message = "录入已结束；松开手柄按键并让摇杆回中后恢复映射".into();
        }
        self.publish_status();
        Ok(())
    }
    fn advance_capture(&mut self, now: Instant) -> Result<()> {
        if self.capture_until.is_some_and(|until| now >= until) {
            self.set_binding_capture(false)?;
        }
        if self.capture_releasing
            && !self.resync_input
            && !self.status.buttons.iter().any(|v| *v)
            && !self
                .status
                .touches
                .iter()
                .flatten()
                .any(|contact| contact.active)
            && self.status.axes[..4].iter().all(|v| v.abs() <= 0.25)
            && self.status.axes[4..].iter().all(|v| *v <= 0.1)
        {
            self.capture_releasing = false;
            self.status.binding_capture = false;
            if self.engine.is_some() {
                self.prepare_engine()?;
            } else if self.config.is_none() {
                self.status.state = "idle".into();
                self.status.message = "录入已结束".into();
            }
            if let Some(reload) = self.pending_reload.take() {
                self.handle_ready(reload)?;
            }
        }
        Ok(())
    }
    fn record_flush(&mut self, start: Instant, duration: Duration, target: Duration) {
        self.pipeline.output.record(start);
        let mut work = std::mem::take(&mut self.interval_work);
        let flush_us = duration.as_micros() as u64;
        self.interval_work.previous_flush_us = flush_us;
        let stats = &mut self.status.stats;
        stats.output_flush_max_us = stats.output_flush_max_us.max(flush_us);
        let Some(previous) = self.last_output_flush.replace(start) else { return };
        let interval = start.saturating_duration_since(previous);
        work.interval_us = interval.as_micros() as u64;
        work.target_us = target.as_micros() as u64;
        work.input_pending = self.input_watermark.is_some() || self.sdl.as_ref().is_some_and(Capture::pending);
        stats.output_intervals += 1;
        if interval >= target * 2 {
            stats.output_long_intervals += 1;
            if self.status_build_started.is_some_and(|begin| begin < start && self.last_status > previous) {
                stats.capture.long_intervals_with_status += 1;
            }
            stats.output_long_with_slow_poll += u64::from(work.sdl_poll_us >= work.target_us);
            stats.output_long_with_slow_input += u64::from(work.input_work_us >= work.target_us);
        }
        if work.interval_us > stats.output_interval_max_us {
            stats.output_interval_max_us = work.interval_us;
            stats.worst_output_interval = Some(work);
        }
        self.output_overrun.add(interval.saturating_sub(target).as_nanos() as u64);
    }

    fn mapping_pass(&mut self, mut pass: IoPass, frame: u64) -> Result<()> {
        // The writer owns absolute deadlines. This clock only bounds a drain
        // slice. Always finish a same-packet XY pair and respect FIFO order.
        pass.output_due = true;
        pass.display_tick = None;
        let start = Instant::now();
        let budget = (pass.output_interval / 2).min(Duration::from_micros(750));
        while self.input_watermark.is_some() || self.sdl.as_ref().is_some_and(Capture::pending) {
            self.poll_inputs(pass)?;
            if self.input_watermark.is_some() || start.elapsed() >= budget
                || !matches!(&self.output, Some(Output::Live(_))) {
                break;
            }
        }
        if self.parked || !matches!(&self.output, Some(Output::Live(_))) { return Ok(()); }
        let now = Instant::now();
        if self.curve_probe.is_some() {
            self.curve_output_pass()?;
            self.mapping_clock = TickClock::default();
        } else if self.output_paused() || self.engine.is_none() {
            self.mapping_clock = TickClock::default();
            self.last_output_flush = None;
        } else {
            let rate = self.io_clock.mapping_hz();
            let elapsed = now.saturating_duration_since(self.last_advance);
            let (ticks, skipped, dt) = if elapsed > Duration::from_nanos(motion_core::timing::MAX_GAP_NS) {
                // Reset stale rates and abort interrupted calibration in the
                // existing engine instead of replaying the gap as fresh input.
                self.mapping_clock = TickClock::default();
                (1, 0, elapsed.as_secs_f32())
            } else {
                self.mapping_clock.processing_ticks(now, rate)
            };
            let timing = &mut self.status.stats.capture;
            timing.mapping_hz = rate;
            timing.mapping_ticks += u64::from(ticks);
            timing.mapping_skipped_ticks += u64::from(skipped);
            let now_ns = self.sdl.as_ref().map_or(0, Capture::now_ns);
            // Per-sample gyro integration and gesture timers already ran on
            // their hardware clocks. Only continuous motion uses fixed dt.
            for _ in 0..ticks {
                self.engine.as_mut().unwrap().advance_output(dt, now_ns);
                self.pipeline.mapping.record(Instant::now());
                self.dispatch_current(true)?;
            }
        }
        self.last_advance = now;
        // An overflow may also have occurred mid-slice. Fence staged edges
        // before the writer can see a partial, now invalid interval.
        if self.sdl.as_ref().is_some_and(Capture::overflowed) {
            return self.begin_input_resync();
        }
        if let Some(Output::Live(writer)) = &mut self.output {
            writer.publish()?;
        }
        // Never credit a new kick that arrived while this pass was running.
        if self.input_watermark.is_none() && !self.sdl.as_ref().is_some_and(Capture::pending) {
            self.io_clock.input_ready.complete(frame);
        }
        self.interval_work.output_prepare_us = now.elapsed().as_micros() as u64;
        while let Some(Output::Live(writer)) = &self.output {
            let Some(record) = writer.take_flush() else { break };
            let c = &mut self.status.stats.capture;
            c.output_wait_misses += u64::from(record.wait == WaitResult::Missed);
            c.output_wait_skips += u64::from(record.wait == WaitResult::Skipped);
            c.output_wait_max_us = c.output_wait_max_us.max(record.waited.as_micros() as u64);
            if let Some(age) = record.handoff {
                c.output_handoff_max_us = c.output_handoff_max_us.max(age.as_micros() as u64);
            } else {
                c.output_no_new_frame += 1;
            }
            if record.after_snapshot && self.last_output_flush.is_some_and(|previous|
                record.start.saturating_duration_since(previous) >= record.target * 2) {
                c.long_intervals_with_writer_snapshot += 1;
            }
            self.record_flush(record.start, record.elapsed, record.target);
        }
        Ok(())
    }
    fn output_pass(&mut self, pass: IoPass, ready: Instant) -> Result<()> {
        // Integrate continuous stick/Flick movement at the output boundary.
        // An input-only pass can become output-due while draining events.
        let advance_at = pass.display_tick.unwrap_or(ready).max(ready);
        let dt = advance_at
            .saturating_duration_since(self.last_advance)
            .as_secs_f32();
        self.last_advance = advance_at;
        // A stale-input recovery can span multiple slices. Include that gap
        // in diagnostics even while normal output is temporarily withheld.
        if !self.status.emitting
            || (self.output_paused() && !self.resync_input)
            || self.engine.is_none()
        {
            self.last_output_flush = None;
        }
        if self.curve_probe.is_some() {
            let mut pass = pass;
            if let (Some(tick), Some(end)) = (pass.display_tick, self.curve_probe.and_then(|p| p.deadline)) {
                pass.display_tick = Some(tick.min(end));
            }
            self.io_clock.begin_flush(pass);
            return self.curve_output_pass();
        }
        if self.output_paused() {
            self.io_clock.begin_flush(pass);
            if let Some(output) = &mut self.output {
                output.retry_imu_clear()?;
            }
            return Ok(());
        }
        let Some(engine) = &mut self.engine else {
            self.io_clock.begin_flush(pass);
            return Ok(());
        };
        let now_ns = self.sdl.as_ref().map_or(0, Capture::now_ns);
        engine.advance_output(dt, now_ns);
        if self.status.emitting {
            self.pipeline.mapping.record(Instant::now());
        }
        if let Some(session) = &mut self.training {
            session.output(dt, now_ns);
        }
        self.dispatch_current(false)?;
        self.interval_work.output_prepare_us = ready.elapsed().as_micros() as u64;
        self.io_clock.begin_flush(pass);
        if let Some(output) = &mut self.output {
            let start = Instant::now();
            output.flush_output()?;
            if self.status.emitting {
                self.record_flush(start, start.elapsed(), pass.output_interval);
            }
        }
        Ok(())
    }
    fn guard_input_age(&mut self, now: Instant) -> Result<()> {
        if self.engine.is_some() && !self.resync_input
            && self.sdl.as_ref().is_some_and(|sdl| sdl.overdue(now) && !sdl.pending())
        {
            // Even an empty poll signals that the device worker made progress.
            self.status.stats.capture.poll_timeouts += 1;
            self.record_health("capture_timeout", "手柄采集超过 100 ms 未更新", true);
            self.begin_input_resync()?;
        }
        Ok(())
    }
    fn begin_input_resync(&mut self) -> Result<()> {
        self.signals.clear_imu();
        // A preview cannot preserve the original FIFO or a recording across lost input.
        self.training = None;
        self.interrupt_curve_probe();
        self.resync_input = true;
        self.input_watermark = None;
        self.deferred_event = None;
        self.status.stats.capture.stale_resyncs += 1;
        self.reset_pad_shortcut_events();
        self.clear_outputs()?;
        if let Some(lost) = self.sdl.as_mut().and_then(Capture::request_baseline) {
            let health = Arc::make_mut(&mut self.health);
            health.overflows += 1;
            health.dropped_polls += lost.polls as u64;
            health.dropped_events += lost.events as u64;
            self.status.stats.stale_events += lost.events as u64;
            let stats = &mut self.status.stats.capture;
            stats.queue_peak_events = stats.queue_peak_events.max(lost.peak_events);
            stats.queue_peak_polls = stats.queue_peak_polls.max(lost.peak_polls);
            let kind = if lost.raw_loss { "sdl_overflow" } else { "capture_overflow" };
            self.record_health(kind, format!("采集积压，丢弃 {} 批、{} 个事件", lost.polls, lost.events), true);
        }
        self.reset_layer_activation()?;
        if let Some(engine) = &mut self.engine {
            if engine.is_measuring() {
                self.measurement_input_interrupted = true;
                engine.reset_pose();
                engine.motion.telemetry.measurement_error =
                    Some("手柄输入积压，当前转角测量已中断，请重新测量".into());
            } else {
                engine.reset();
            }
            self.status.motion = engine.motion.telemetry.clone();
        }
        Ok(())
    }
    fn finish_input_resync(&mut self, snapshot: Vec<InputEvent>) -> Result<()> {
        for event in snapshot {
            self.input(event, true)?;
        }
        self.resync_input = false;
        Arc::make_mut(&mut self.health).baselines += 1;
        self.record_health("baseline", "已同步手柄状态", false);
        if !self.status.binding_capture && self.curve_probe.is_none() {
            self.sync_layer_edges(false)?;
        }
        self.track_pad_shortcut(true);
        if !self.output_paused() {
            if let Some(engine) = &self.engine {
                self.dispatch(engine.frame.clone())?;
            }
        }
        Ok(())
    }
    fn poll_inputs(&mut self, pass: IoPass) -> Result<()> {
        let tracking = self.engine.is_some();
        let resume = self.input_watermark.take();
        let Some(sdl) = &mut self.sdl else {
            return Ok(());
        };
        // Consume a completed poll without waiting for a device. A sliced
        // batch retains its original watermark until its last edge is mapped.
        let watermark = if let Some(at) = resume {
            at
        } else {
            let Some(batch) = sdl.next() else { return Ok(()) };
            let handoff = batch.completed.elapsed();
            if tracking {
                let stats = &mut self.status.stats;
                let us = batch.stages.iter().sum::<Duration>().as_micros() as u64;
                stats.capture.xinput_slot = batch.native.slot;
                stats.capture.xinput_packets += u64::from(batch.native.changed);
                stats.capture.xinput_axis_events += batch.native.axes;
                stats.capture.xinput_fallbacks += u64::from(batch.native.fallback);
                stats.capture.xinput_read_max_us = stats.capture.xinput_read_max_us.max(batch.native.us);
                stats.sdl_polls += 1;
                self.pipeline.input.record(batch.completed);
                stats.sdl_poll_total_us += us;
                if us >= stats.sdl_poll_max_us {
                    stats.sdl_poll_max_us = us;
                    let [update, flush, watchdog] = batch.stages.map(|t| t.as_micros() as u64);
                    stats.capture.slowest_update_us = update;
                    stats.capture.slowest_flush_us = flush;
                    stats.capture.slowest_watchdog_us = watchdog;
                }
                let handoff_us = handoff.as_micros() as u64;
                stats.capture.queue_peak_events = stats.capture.queue_peak_events.max(batch.peak);
                stats.capture.queue_peak_polls = stats.capture.queue_peak_polls.max(batch.poll_peak);
                stats.capture.handoff_max_us = stats.capture.handoff_max_us.max(handoff_us);
                self.interval_work.polls += 1;
                // The poll ran concurrently. It is not time spent blocking
                // the output thread and must not enter sdl_poll_us.
                self.interval_work.capture_handoff_us =
                    self.interval_work.capture_handoff_us.max(handoff_us);
            }
            if let Some(snapshot) = batch.baseline {
                if handoff > Duration::from_nanos(MAX_EVENT_AGE_NS) {
                    sdl.request_baseline();
                    return Ok(());
                }
                return self.finish_input_resync(snapshot);
            }
            if self.resync_input {
                self.status.stats.stale_events += sdl.current.len() as u64;
                return Ok(());
            }
            if handoff > Duration::from_nanos(MAX_EVENT_AGE_NS) {
                self.status.stats.stale_events += sdl.current.len() as u64;
                self.record_health("stale_poll", format!("采集批次等待 {} ms", handoff.as_millis()), true);
                return self.begin_input_resync();
            }
            batch.watermark
        };
        let drain_start = Instant::now();
        let limit = IoClock::drain_limit(pass, drain_start);
        let mut budget_expired = false;
        let mut drained = false;
        let mut finish_pair = None;
        for index in 0..256 {
            let Some(sdl) = &mut self.sdl else { break };
            let next = match self.deferred_event.take() {
                Some(event) => Some(event),
                None => sdl.current.next(),
            };
            let Some(event) = next else {
                drained = true;
                break;
            };
            if matches!(event, InputEvent::Disconnected { .. }) {
                self.lost_device()?;
                break;
            }
            let host_ns = event.time().host_ns;
            // SDL emits one event per axis. Allow one adjacent companion with
            // the same timestamp, keeping any other event first in the FIFO.
            if let Some((stamp, other)) = finish_pair {
                if !matches!(event, InputEvent::Axis { index, .. } if index == other && stamp == host_ns) {
                    self.deferred_event = Some(event);
                    break;
                }
            }
            let pair = match event {
                InputEvent::Axis { index: axis @ 0..=3, .. } => Some((host_ns, axis ^ 1)),
                _ => None,
            };
            if index == 255 && self.status.emitting && pair.is_some() && finish_pair.is_none() {
                self.deferred_event = Some(event);
                self.status.stats.input_full_batches += 1;
                break;
            }
            let first_axis = finish_pair.is_none() && self.engine.is_some()
                && self.config.is_some() && !self.measurement_input_interrupted
                && !self.status.binding_capture && !self.status.ui_navigation
                && self.grip_playback.is_none() && self.trigger_preview.is_none() && self.curve_probe.is_none()
                && self.press_handoffs.is_empty() && pair.is_some_and(|(stamp, other)| {
                    matches!(sdl.current.as_slice().first(), Some(InputEvent::Axis { time, index, .. })
                        if *index == other && time.host_ns == stamp && event.time().sensor_ns == time.sensor_ns)
                });
            let age = sdl.now_ns().saturating_sub(host_ns);
            let stats = &mut self.status.stats;
            if tracking {
                self.interval_work.input_events += 1;
                self.interval_work.queue_max_us = self.interval_work.queue_max_us.max(age / 1000);
                stats.queue_max_us = stats.queue_max_us.max(age / 1000);
                if index == 255 {
                    stats.input_full_batches += 1;
                }
            }
            if tracking && matches!(event, InputEvent::Button { .. } | InputEvent::Axis { .. } | InputEvent::Touch { .. }) {
                stats.input_events += 1;
            }
            if let InputEvent::Gyro { time, value } = event {
                self.interval_work.gyro_samples += 1;
                self.signals.gyro(time, value);
                if let Some(last) = self.last_gyro_host_ns.replace(host_ns).filter(|_| tracking) {
                    stats.gyro_host_gap_max_us = stats.gyro_host_gap_max_us
                        .max(host_ns.saturating_sub(last) / 1000);
                }
            }
            if age > MAX_EVENT_AGE_NS {
                self.status.stats.stale_events += u64::from(tracking);
                self.record_health("stale_event", format!("输入事件等待 {} ms", age / 1_000_000), true);
                return self.begin_input_resync();
            }
            if let InputEvent::Accel { time, value } = event {
                self.signals.accel(time, value);
            }
            if self.measurement_input_interrupted
                && matches!(event, InputEvent::Gyro { .. } | InputEvent::Accel { .. })
            {
                continue;
            }
            self.queue.add(age);
            let start = Instant::now();
            // A real button edge must still be able to cancel an interrupted
            // measurement while mapping is only resynchronizing its state.
            if self.measurement_input_interrupted && self.consume_calibration_button(&event, false)?
            {
                continue;
            }
            self.input_component(
                event,
                self.config.is_none() || self.measurement_input_interrupted,
                first_axis,
            )?;
            self.processing.add(start.elapsed().as_nanos() as u64);
            if finish_pair.is_some() {
                break;
            }
            if self.status.emitting && match limit {
                Some(limit) => Instant::now() >= limit,
                None => self.io_clock.output_due_at(pass, Instant::now()),
            } {
                budget_expired = true;
                if pair.is_none() {
                    break;
                }
                finish_pair = pair;
            } else if index == 254 && self.status.emitting {
                // Reserve the last slot for a companion axis at the batch cap.
                finish_pair = pair;
            }
        }
        if !drained && self.status.device.is_some() {
            // Hitting the budget on the final event is a completed poll, not
            // a backlog. Keep a single lookahead in order across slices.
            if self.deferred_event.is_none() {
                if let Some(sdl) = &mut self.sdl {
                    match sdl.current.next() {
                        Some(InputEvent::Disconnected { .. }) => return self.lost_device(),
                        Some(event) => self.deferred_event = Some(event),
                        None => drained = true,
                    }
                }
            }
            if self.deferred_event.is_some() {
                self.input_watermark = Some(watermark);
                self.status.stats.input_budget_yields += u64::from(budget_expired);
            }
        }
        if self.status.device.is_some() && self.connected_input().is_none() {
            return self.lost_device();
        }
        if drained && self.config.is_some() && !self.output_paused() && !self.seeding {
            if let Some(engine) = &mut self.engine {
                let before = engine.base_trigger_inputs();
                if let Some(session) = &mut self.training {
                    session.advance_input(watermark);
                }
                let changed = engine.advance_input(watermark);
                let trigger_changed = before != engine.base_trigger_inputs();
                self.track_pad_shortcut(false);
                // Long presses, delayed taps and pulse expiry can change a
                // layer without a new SDL edge or a change in output keys.
                let layer_changed = (trigger_changed || self.layer_activation.has_action_conditions())
                    && self.sync_layers()?;
                if changed || trigger_changed || layer_changed {
                    self.dispatch_current(true)?;
                }
            }
        }
        if tracking {
            self.interval_work.input_work_us += drain_start.elapsed().as_micros() as u64;
        }
        Ok(())
    }

    // Keep the last measured window available after stopping. Idle button
    // monitoring must not replace mapping latency with empty histograms.
    fn update_timing_stats(&mut self) {
        let Some(engine) = &self.engine else { return };
        let stats = &mut self.status.stats;
        stats.gyro_events = engine.gyro_events;
        stats.invalid_timestamps = engine.clock.stats.invalid_timestamps;
        stats.gaps = engine.clock.stats.gaps;
        for (histogram, p99) in [
            (&self.processing, &mut stats.process_p99_us),
            (&self.queue, &mut stats.queue_p99_us),
            (&self.output_overrun, &mut stats.output_overrun_p99_us),
        ] {
            let window = histogram.summary();
            if window.count > 0 {
                *p99 = window.p99_us;
            }
        }
    }
    fn recover_writer(&mut self, error: anyhow::Error) -> Result<()> {
        if let Some(cause) = error.downcast_ref::<motion_core::output::OutputInterruption>() {
            Arc::make_mut(&mut self.health).output_interruptions += 1;
            self.record_health("output_pressure", cause.0, true);
            return self.begin_input_resync();
        }
        let Some(Output::Live(writer)) = &mut self.output else { return Err(error) };
        if !writer.finished() || writer.emergency() || emergency_stop() { return Err(error); }
        let Some(sdl) = self.sdl.as_ref().filter(|sdl| sdl.is_connected()) else { return Err(error) };
        let Some(config) = self.config.as_ref().filter(|c| c.emit) else { return Err(error) };
        sdl.check()?;
        self.restarts.retain(|at| at.elapsed() < Duration::from_secs(30));
        if self.restarts.len() >= 2 {
            return Err(error.context("30 秒内已重建两次输出线程，停止重试"));
        }
        let reason = format!("{error:#}");
        let restarted = writer.restart(self.io_clock.input_ready.clone(), config.io_rates,
            config.mouse_display_sync, sdl.driver());
        match restarted {
            Ok(true) => {}
            Ok(false) => return Err(error),
            Err(e) => return Err(error.context(format!("输出线程重建失败，{e:#}"))),
        }
        self.restarts.push_back(Instant::now());
        Arc::make_mut(&mut self.health).worker_restarts += 1;
        self.record_health("worker_restart", &reason, true);
        self.begin_input_resync().with_context(|| reason)
    }

    pub fn tick(&mut self) -> Result<()> {
        if self.config.is_some() && (emergency_stop()
            || matches!(&self.output, Some(Output::Live(w)) if w.emergency())) {
            self.stop_mapping("紧急停止：输出已释放")?;
            self.publish_status();
        }
        if let Some(Output::Live(writer)) = &self.output {
            if writer.finished() {
                return self.recover_writer(writer.failure());
            }
            let stalled_us = writer.stalled_us();
            if stalled_us > 0 {
                if let Some(reason) = writer.interruption() {
                    Arc::make_mut(&mut self.health).output_interruptions += 1;
                    self.record_health("output_pressure", reason, true);
                } else {
                    let stats = &mut self.status.stats.capture;
                    stats.output_stalls += 1;
                    stats.output_stall_max_us = stats.output_stall_max_us.max(stalled_us);
                    self.record_health("mapping_stall", format!("映射未更新 {} ms", stalled_us / 1000), true);
                }
                self.begin_input_resync()?;
            }
        }
        self.expire_curve_probe()?;
        // The helpers have 400 ms and longer heartbeat periods. Avoid two
        // process-handle checks and two manager locks on every gyro wake.
        // F12, physical disconnects and device errors remain per-pass checks.
        if self.last_supervision.is_none_or(|last| last.elapsed() >= Duration::from_millis(4)) {
            if let Some(status) = self.visibility.heartbeat()? {
                self.status.visibility = status;
            }
            motion_core::hidmaestro::heartbeat()?;
            self.last_supervision = Some(Instant::now());
        }
        self.advance_capture(Instant::now())?;
        if self.config.is_none()
            && !self.status.binding_capture
            && Instant::now() >= self.next_discovery
        {
            if let Err(error) = self.refresh_devices() {
                // A background rescan must not erase the reason output stopped.
                if self.status.state != "faulted" {
                    self.status.message = format!("设备发现暂不可用：{error:#}");
                }
            }
        }
        if self.config.is_some()
            && self.engine.is_none()
            && !self.status.binding_capture
            && !self.status.mapping_paused
            && Instant::now() >= self.next_discovery
        {
            if let Err(error) = self.discover() {
                // SDL discovery errors can retry while the original interface is absent.
                if !self.parked { self.close_output()?; }
                self.engine.take();
                self.close_input();
                self.status.state = "waiting".into();
                self.status.message = format!("连接尚未就绪，稍后重试：{error:#}");
                self.next_discovery = Instant::now() + Duration::from_secs(2);
            }
        }
        if let Some(calibration) = &self.calibration {
            self.status.calibration_progress = calibration.progress();
            if calibration.done() {
                let result = self.calibration.take().unwrap().result_full(
                    &self
                        .config
                        .as_ref()
                        .context("Calibration lost config")?
                        .sensor_calibration,
                );
                match result {
                    Ok((bias, sensor)) => {
                        let config = self.config.as_mut().context("Calibration lost config")?;
                        config.bias = bias;
                        config.sensor_calibration = sensor.clone();
                        self.publisher.reliable(Event::Calibration {
                            device_path: config.device_path.clone(),
                            bias,
                            sensor,
                        })?;
                    }
                    Err(error) => {
                        self.status.reload_error = Some(error.to_string());
                    }
                }
                self.status.calibration_progress = 0.0;
                self.prepare_engine()?;
                if let Some(reload) = self.pending_reload.take() {
                    self.handle_ready(reload)?;
                }
            }
        }
        if let Some(sdl) = &self.sdl {
            sdl.check()?;
            if self.status.device.is_some() && !sdl.is_connected() {
                return self.lost_device();
            }
        }
        if self.sdl.as_ref().is_some_and(Capture::overflowed) {
            self.begin_input_resync()?;
        }
        self.guard_input_age(Instant::now())?;
        let frame = self.io_clock.input_ready.published_frame();
        let local_pass = if self.parked {
            std::thread::sleep(Duration::from_millis(4));
            None
        } else if matches!(&self.output, Some(Output::Live(_))) {
            let slice = self.io_clock.mapping_slice(Instant::now());
            if let Err(error) = self.mapping_pass(slice, frame) {
                return self.recover_writer(error);
            }
            None
        } else {
            let mut pass = self.io_clock.begin(Instant::now());
            let service_input = self.input_watermark.is_some()
                || self.sdl.as_ref().is_some_and(Capture::pending);
            if !pass.input_due && !pass.output_due && !service_input {
                let stop = self.curve_probe.and_then(|p| p.deadline);
                self.io_clock.wait_until(stop.map_or(pass.wake, |end| end.min(pass.wake)));
                return Ok(());
            }
            if service_input {
                self.poll_inputs(pass)?;
                if !pass.output_due && self.status.emitting {
                    // A deadline can fall inside a slice. Flush before taking
                    // another poll or doing UI and feedback work.
                    pass.output_due = self.io_clock.output_due_at(pass, Instant::now());
                }
                if !pass.output_due && self.input_watermark.is_some() && self.status.emitting {
                    // Recheck the output deadline before feedback or UI publication.
                    self.io_clock.finish(pass, true, None);
                    return Ok(());
                }
            }
            if pass.output_due {
                self.output_pass(pass, Instant::now())?;
            }
            Some(pass)
        };
        if self.last_stats.elapsed() >= Duration::from_secs(1) {
            let window = self.signals.finish_window(self.last_stats.elapsed());
            self.status.stats.gyro_quality = self.status.device.as_ref()
                .filter(|device| device.gyro && self.engine.is_some())
                .map(|_| window);
            if let Some(engine) = &self.engine {
                let count = engine.gyro_events;
                self.status.stats.gyro_hz = count.saturating_sub(self.last_samples) as f64
                    / self.last_stats.elapsed().as_secs_f64();
                self.last_samples = count;
            } else {
                self.status.stats.gyro_hz = 0.0;
            }
            self.update_timing_stats();
            self.output_overrun = Histogram::default();
            if let Some(output) = &self.output {
                self.status.stats.mouse_counts = output.mouse_counts();
                self.status.stats.output = output.stats();
                self.remember_ack();
            }
            let elapsed = self.last_stats.elapsed();
            let active = (self.status.emitting && !self.output_paused())
                .then(|| (self.io_clock.mapping_hz(), self.io_clock.output_hz()));
            let dropped = match &self.output {
                Some(Output::Live(writer)) => writer.take_dropped_flushes(),
                _ => 0,
            };
            let pipeline = self.status.stats.io_rates.and_then(|rates| {
                self.pipeline.finish(Instant::now(), rates.polling_hz, active, dropped)
            });
            let stats = &mut self.status.stats;
            let out = &stats.output;
            let totals = [stats.sdl_polls, stats.input_events, out.mouse_reports + out.keyboard_reports + out.pad_reports];
            let previous = std::mem::replace(&mut self.rate_baseline, totals);
            let rate = |i: usize| totals[i].saturating_sub(previous[i]) as f64 / elapsed.as_secs_f64();
            let start = stats.performance_window.as_ref().map_or(0, |w| w.elapsed_ms);
            stats.performance_window = self.engine.as_ref().map(|_| motion_core::protocol::PerformanceWindow {
                elapsed_ms: start + elapsed.as_millis() as u64,
                poll_hz: rate(0),
                events_hz: rate(1),
                output_hz: rate(2),
                pipeline,
            });
            self.last_stats = Instant::now();
            self.processing = Histogram::default();
            self.queue = Histogram::default();
        }
        // Supply a continuous test stream in smaller chunks than either physical packet.
        let feedback_ms = if self.grip_playback.is_some() { 4 } else { 8 };
        if !self.parked && self.last_feedback.elapsed() >= Duration::from_millis(feedback_ms) {
            let start = Instant::now();
            self.update_feedback();
            self.last_feedback = Instant::now();
            if self.engine.is_some() {
                self.status.stats.feedback_tick_max_us = self.status.stats.feedback_tick_max_us
                    .max(self.last_feedback.duration_since(start).as_micros() as u64);
            }
        }
        let radial = self.engine.as_ref().and_then(Engine::radial_selection);
        let interval = if self.training.is_some() || radial != self.last_radial {
            16
        } else if self.status.ui_navigation { 33 } else { 66 };
        if self.last_status.elapsed() >= Duration::from_millis(interval) {
            self.last_radial = radial;
            let start = Instant::now();
            if self.precision.is_some() {
                let interrupted = self.output_paused() || self.status.ui_navigation;
                if interrupted || self.precision.as_ref().is_some_and(|p| p.expired()) {
                    self.finish_precision(interrupted);
                }
            }
            if self.output_watch.is_some_and(|end| start >= end) {
                self.output_watch = None;
                if let Some(output) = self.output.as_mut() { output.set_pad_trace(false); }
            }
            if let Some(Output::Live(writer)) = &self.output {
                self.status.stats.capture.writer_snapshot_max_us = writer.snapshot_cost();
            }
            self.publish_status();
            self.last_status = Instant::now();
            self.status_build_started = Some(start);
            let stats = &mut self.status.stats.capture;
            stats.status_build_max_us = stats.status_build_max_us.max(start.elapsed().as_micros() as u64);
        }
        let backlog = self.input_watermark.is_some() || self.sdl.as_ref().is_some_and(Capture::pending);
        if let Some(pass) = local_pass {
            self.io_clock.finish(pass, backlog, self.curve_probe.and_then(|p| p.deadline));
        } else if !backlog && !self.parked {
            self.io_clock.wait_mapping(frame);
        }
        Ok(())
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        let _ = self.stop("引擎退出");
    }
}

pub fn run(dll: &Path) -> Result<()> {
    use std::io::{BufWriter, Write};
    let (output, events) = mpsc::sync_channel(128);
    let done = Arc::new(AtomicBool::new(false));
    let out_done = done.clone();
    let writer_thread = std::thread::spawn(move || {
        let mut writer = BufWriter::new(std::io::stdout().lock());
        let mut last_history = None;
        let mut last_health = None;
        for mut event in events {
            // The UI needs current state every pass. Send the much larger HID
            // history once per diagnostic refresh and keep it for export.
            if let Event::Status { status } = &mut event {
                // The control-plane reader retains the previous immutable
                // timeline. Never serialize an unchanged event list per frame.
                if let Some(health) = status.stats.recovery.take() {
                    if !last_health.as_ref().is_some_and(|old| Arc::ptr_eq(old, &health)) {
                        last_health = Some(health.clone());
                        status.stats.recovery = Some(health);
                    }
                }
                let stats = &mut status.stats.output;
                let history = stats.hid_gamepad.as_ref().map(|h| (status.revision, h.submitted_reports));
                if history == last_history { stats.hid_gamepad = None; }
                last_history = history;
            }
            if serde_json::to_writer(&mut writer, &event).is_err()
                || writer.write_all(b"\n").is_err()
                || writer.flush().is_err()
            {
                break;
            }
        }
        out_done.store(true, Ordering::Relaxed);
    });
    let publisher = Publisher(output);
    publisher.reliable(Event::Hello {
        protocol: PROTOCOL_VERSION,
        version: env!("CARGO_PKG_VERSION").into(),
    })?;
    let (tx, jobs) = mpsc::sync_channel::<Control>(32);
    // One ordered builder for the watcher and explicit requests. Only two
    // completed engines can await handoff. F12 stays on the live I/O path.
    let (ready, rx) = mpsc::sync_channel(2);
    std::thread::Builder::new().name("profile-prepare".into()).spawn(move || {
        for job in jobs {
            if ready.send(job.prepare()).is_err() { break; }
        }
    })?;
    let reader_tx = tx.clone();
    let input_done = done.clone();
    std::thread::spawn(move || {
        let mut input = std::io::stdin().lock();
        loop {
            match motion_core::protocol::read_packet::<Request>(&mut input) {
                Ok(Some(request)) => {
                    if reader_tx.send(Control::Request(request)).is_err() {
                        break;
                    }
                }
                _ => {
                    // EOF outranks queued profile builds. Drop releases the
                    // live dispatcher even if the builder is still compiling.
                    input_done.store(true, Ordering::Release);
                    let _ = reader_tx.try_send(Control::Closed);
                    break;
                }
            }
        }
    });
    let watch = Arc::new(Mutex::new(None));
    watch_profiles(watch.clone(), tx, done.clone());
    let mut runtime = Runtime::new(dll.to_owned(), publisher, watch);
    match runtime.visibility.recover() {
        Ok(status) => runtime.status.visibility = status,
        Err(error) => {
            runtime.status.visibility.error = Some(format!("上次隐藏恢复未完成：{error:#}"));
            runtime.status.state = "faulted".into();
            runtime.publish_status();
        }
    }
    if let Err(error) = runtime.scan() {
        runtime.status.message = format!("设备发现暂不可用：{error:#}");
    }
    motion_core::timing::prepare_engine_thread();
    'service: while !done.load(Ordering::Acquire) {
        for _ in 0..16 {
            match rx.try_recv() {
                Ok(control) => {
                    if !runtime.handle_ready(control)? {
                        break 'service;
                    }
                }
                Err(mpsc::TryRecvError::Empty) => break,
                Err(mpsc::TryRecvError::Disconnected) => break 'service,
            }
        }
        if let Err(error) = runtime.tick() {
            runtime.fault(format!("输出已暂停：{error:#}"));
        }
    }
    done.store(true, Ordering::Relaxed);
    drop(runtime);
    let _ = writer_thread.join();
    Ok(())
}

#[cfg(test)]
impl Runtime {
    fn apply(&mut self, id: String, profile: Profile, path: PathBuf) -> Result<()> {
        self.apply_profile(id, profile, path, false, None)
    }
    pub fn control(&mut self, control: Control) -> Result<bool> {
        self.handle_ready(control.prepare())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::timing::io_schedule;
    use motion_core::{engine::PadState, output::GamepadStatus, timing::SampleTime};
    use std::{cell::RefCell, rc::Rc};

    #[test]
    fn raw_receiver_collections_do_not_mask_a_late_standard_gamepad() {
        let raw = |id: u32, path: &str| Device {
            id,
            name: "Controller (XBOX 360 For Windows)".into(),
            vendor: 0x4131,
            product: 0x3519,
            path: path.into(),
            gameinput_container: None, apex_input: None,
            origin: InputOrigin::Physical,
            gamepad: false,
            gyro: false,
            accelerometer: false,
            touchpads: 0,
            rumble: false,
            lightbar: false,
            buttons: vec![],
            open_error: None,
        };
        let mut devices = vec![raw(5, "HID#MI_02&COL02"), raw(6, "HID#MI_04")];
        let scan = ScanSummary::from_devices(&devices);
        assert_eq!((scan.usable, scan.physical_raw, scan.open_errors), (0, 2, 0));
        devices.push(Device {
            gamepad: true,
            origin: InputOrigin::Unknown,
            buttons: vec!["south".into()],
            ..raw(7, &"a".repeat(64))
        });
        assert_eq!(ScanSummary::from_devices(&devices).usable, 1);
        devices[2].open_error = Some("busy".into());
        let scan = ScanSummary::from_devices(&devices);
        assert_eq!((scan.usable, scan.open_errors), (0, 1));
        devices[2].open_error = None;
        devices[2].origin = InputOrigin::Virtual;
        assert_eq!(ScanSummary::from_devices(&devices).usable, 0);
    }

    #[test]
    fn finishing_angle_measurement_returns_the_final_sample_and_checks_the_revision() {
        let (mut runtime, _, rx) = fixture();
        let engine = runtime.engine.as_mut().unwrap();
        engine.begin_measurement("yaw").unwrap();
        engine.motion.telemetry.measured_degrees = 123.45;
        runtime.status.revision = 5;

        for revision in [4, 5] {
            runtime
                .control(Control::Request(Request {
                    id: revision,
                    command: Command::EndMeasure {
                        expected_revision: Some(revision),
                    },
                }))
                .unwrap();
            let reply = rx
                .try_iter()
                .find(|event| matches!(event, Event::Reply { .. }));
            if revision == 4 {
                assert!(matches!(
                    reply,
                    Some(Event::Reply {
                        ok: false,
                        measurement: None,
                        ..
                    })
                ));
                assert!(runtime.engine.as_ref().unwrap().is_measuring());
            } else {
                let Some(Event::Reply {
                    ok: true,
                    measurement: Some(result),
                    ..
                }) = reply
                else {
                    panic!("Expected the final measurement")
                };
                assert_eq!(result.degrees, 123.45);
                assert!(runtime.status.motion.measuring.is_none());
            }
        }
    }

    #[test]
    fn stalled_capture_keeps_output_running_then_releases_until_a_fresh_snapshot() {
        let (mut runtime, held, _rx) = fixture();
        let start = Instant::now();
        runtime.sdl = Some(Capture::simulated(start));
        runtime.sdl.as_ref().unwrap().simulate_poll(&[down()], None);
        runtime.status.emitting = true;
        runtime.last_advance = start;
        let period = Duration::from_millis(1);
        let mut schedule = io_schedule::IoSchedule::output_only(start);
        // No more samples arrive for the next 36 output periods.
        for slot in 0..=36 {
            let now = start + period * slot;
            let pass = schedule.begin(now, period, period, None, Duration::ZERO);
            assert!(pass.output_due);
            runtime.guard_input_age(now).unwrap();
            runtime.poll_inputs(pass).unwrap();
            runtime.output_pass(pass, now).unwrap();
            assert!(!held.borrow().is_empty());
            schedule.finish(pass, now, None);
        }
        assert_eq!(runtime.status.stats.output_intervals, 36);
        assert_eq!(runtime.status.stats.sdl_polls, 1);
        assert_eq!(runtime.status.stats.capture.poll_timeouts, 0);
        let serial = runtime.status.input_serial;
        let late = Instant::now() + Duration::from_millis(120);
        runtime.guard_input_age(late).unwrap();
        runtime.guard_input_age(late + period).unwrap();
        assert_eq!(runtime.status.stats.capture.poll_timeouts, 1);
        assert!(held.borrow().is_empty());
        let pass = schedule.begin(late, period, period, None, Duration::ZERO);
        // A poll already in flight at timeout cannot re-arm the mapping.
        runtime.sdl.as_ref().unwrap().simulate_poll(&[down()], None);
        runtime.poll_inputs(pass).unwrap();
        assert!(held.borrow().is_empty());
        runtime.sdl.as_ref().unwrap().simulate_poll(&[], Some(vec![down()]));
        runtime.poll_inputs(pass).unwrap();
        assert!(!runtime.resync_input);
        assert!(!held.borrow().is_empty());
        assert_eq!(runtime.status.input_serial, serial);
    }

    #[test]
    fn capture_overflow_rebases_without_a_partial_press_or_replayed_shortcuts() {
        let (mut runtime, held, _rx) = fixture();
        let now = Instant::now();
        runtime.sdl = Some(Capture::simulated(now));
        runtime.input(down(), false).unwrap();
        let serial = runtime.status.input_serial;
        assert!(!held.borrow().is_empty());
        let capture = runtime.sdl.as_ref().unwrap();
        for _ in 0..capture::MAX_POLLS {
            capture.simulate_poll(&[down()], None);
        }
        assert!(!capture.overflowed());
        capture.simulate_poll(&[down()], None);
        assert!(capture.overflowed());
        // Include a further poll arriving before the recovery baseline.
        capture.simulate_poll(&[down()], None);
        runtime.begin_input_resync().unwrap();
        assert_eq!(runtime.health.dropped_events, (capture::MAX_POLLS + 2) as u64);
        assert_eq!(runtime.health.overflows, 1);
        assert!(held.borrow().is_empty());
        let mut schedule = io_schedule::IoSchedule::output_only(now);
        let period = Duration::from_millis(1);
        let pass = schedule.begin(now, period, period, None, Duration::ZERO);
        runtime.sdl.as_ref().unwrap().simulate_poll(&[], Some(vec![down()]));
        runtime.poll_inputs(pass).unwrap();
        assert_eq!(runtime.health.baselines, 1);
        assert_eq!(runtime.status.input_serial, serial);
        assert!(!held.borrow().is_empty());
    }

    #[test]
    fn recovery_history_keeps_the_first_cause_when_the_ring_wraps_and_after_stop() {
        let (mut runtime, _held, _rx) = fixture();
        runtime.record_health("fault", "first", true);
        for _ in 0..32 { runtime.record_health("later", "second", true); }
        runtime.stop("stopped").unwrap();
        let health = runtime.status_snapshot().stats.recovery.unwrap();
        assert_eq!(health.events.len(), 24);
        assert_eq!(health.first_cause.as_deref(), Some("first"));
    }

    #[test]
    fn input_resync_restores_held_controls_without_new_presses() {
        let (mut runtime, held, _) = fixture();
        runtime.input(down(), false).unwrap();
        let previous = held.borrow().clone();
        let serial = runtime.status.input_serial;
        assert!(!previous.is_empty());

        runtime.begin_input_resync().unwrap();
        assert!(runtime.output_paused());
        assert!(held.borrow().is_empty());

        runtime.finish_input_resync(vec![down()]).unwrap();
        assert!(!runtime.output_paused());
        assert_eq!(*held.borrow(), previous);
        assert_eq!(runtime.status.input_serial, serial);
    }

    #[test]
    fn latched_outputs_and_layers_clear_on_capture_disconnect_stop_and_fault() {
        for operation in ["capture", "disconnect", "stop", "fault", "resync"] {
            let (mut runtime, held, _rx) = fixture();
            let profile = &mut runtime.config.as_mut().unwrap().profile;
            profile.actions = serde_json::from_value(serde_json::json!([
                {"name":"Latch", "input":"south", "output":"key:SPACE", "toggle":true}
            ]))
            .unwrap();
            profile.layers = serde_json::from_value(serde_json::json!([
                {"id":"toggle", "name":"Toggle layer", "input":"left_shoulder", "activation_mode":"toggle"}
            ])).unwrap();
            runtime.engine = Some(Engine::new(profile.clone()).unwrap());
            let edge = |index, down, ns| InputEvent::Button {
                index,
                down,
                time: SampleTime {
                    host_ns: ns,
                    sensor_ns: ns,
                },
            };
            let shoulder = motion_core::profile::BUTTONS
                .iter()
                .position(|p| *p == "left_shoulder")
                .unwrap() as u8;
            runtime
                .input(edge(shoulder, true, 1_000_000), false)
                .unwrap();
            runtime
                .input(edge(shoulder, false, 2_000_000), false)
                .unwrap();
            runtime.input(edge(0, true, 3_000_000), false).unwrap();
            runtime.input(edge(0, false, 4_000_000), false).unwrap();
            assert!(held.borrow().contains("key:SPACE"), "{operation}");
            assert_eq!(runtime.status.active_layers, ["Toggle layer"]);
            match operation {
                "capture" => runtime.set_binding_capture(true).unwrap(),
                "disconnect" => runtime.lost_device().unwrap(),
                "stop" => runtime.stop("test").unwrap(),
                "fault" => runtime.fault("Synthetic fault".into()),
                _ => {
                    runtime.begin_input_resync().unwrap();
                    runtime
                        .finish_input_resync(vec![
                            edge(shoulder, true, 5_000_000),
                            edge(0, true, 5_000_000),
                        ])
                        .unwrap();
                }
            }
            assert!(held.borrow().is_empty(), "{operation}");
            assert!(runtime.status.active_layers.is_empty(), "{operation}");
            if let Some(engine) = &runtime.engine {
                assert!(
                    engine.mapping_status().iter().all(|a| !a.latched),
                    "{operation}"
                );
            }
            if operation == "resync" {
                runtime
                    .input(edge(shoulder, false, 6_000_000), false)
                    .unwrap();
                runtime.input(edge(0, false, 7_000_000), false).unwrap();
                runtime
                    .input(edge(shoulder, true, 8_000_000), false)
                    .unwrap();
                runtime.input(edge(0, true, 9_000_000), false).unwrap();
                assert_eq!(runtime.status.active_layers, ["Toggle layer"]);
                assert!(held.borrow().contains("key:SPACE"));
            }
        }
    }

    #[test]
    fn input_resync_interrupts_angle_measurement_until_finish() {
        let (mut runtime, held, rx) = fixture();
        let engine = runtime.engine.as_mut().unwrap();
        engine.begin_measurement("yaw").unwrap();
        engine.motion.telemetry.measured_degrees = 180.0;

        runtime.begin_input_resync().unwrap();
        runtime.finish_input_resync(vec![down()]).unwrap();
        assert!(runtime.output_paused());
        assert!(held.borrow().is_empty());
        assert_eq!(runtime.status.motion.measuring.as_deref(), Some("yaw"));
        assert!(runtime.status.motion.measurement_error.is_some());

        runtime
            .control(Control::Request(Request {
                id: 1,
                command: Command::EndMeasure {
                    expected_revision: None,
                },
            }))
            .unwrap();
        assert!(rx.try_iter().any(|event| matches!(
            event,
            Event::Reply {
                id: 1,
                ok: true,
                measurement: Some(result),
                ..
            } if result.error.is_some() && result.degrees == 180.0
        )));
        assert!(!runtime.output_paused());
        assert!(runtime.status.motion.measuring.is_none());
    }

    #[test]
    fn sensor_calibration_release_failure_stops_mapping_without_persisting() {
        struct FailFirstRelease {
            sink: Recording,
            fail_release: bool,
        }
        impl Sink for FailFirstRelease {
            fn button(&mut self, name: &str, down: bool) -> Result<()> {
                if !down && std::mem::take(&mut self.fail_release) {
                    bail!("simulated release failure");
                }
                self.sink.button(name, down)
            }
            fn mouse(&mut self, dx: i32, dy: i32) -> Result<()> {
                self.sink.mouse(dx, dy)
            }
            fn gamepad(&mut self, pad: PadState) -> Result<()> {
                self.sink.gamepad(pad)
            }
        }

        let (mut runtime, held, rx) = fixture();
        runtime.config.as_mut().unwrap().emit = true;
        runtime.status.emitting = true;
        runtime.output = Some(Output::Local(Dispatcher::new(Box::new(FailFirstRelease {
            sink: Recording(held.clone()),
            fail_release: true,
        }))));
        runtime.input(down(), false).unwrap();
        assert!(!held.borrow().is_empty());
        runtime
            .control(Control::Request(Request {
                id: 1,
                command: Command::SetSensorCalibration {
                    calibration: Default::default(),
                },
            }))
            .unwrap();

        assert_eq!(runtime.status.state, "faulted");
        assert!(!runtime.status.emitting);
        assert!(runtime.output.is_none());
        assert!(held.borrow().is_empty());
        let events: Vec<_> = rx.try_iter().collect();
        assert!(!events
            .iter()
            .any(|event| matches!(event, Event::Calibration { .. })));
        assert!(events.iter().any(|event| matches!(
            event,
            Event::Reply {
                id: 1, ok: false, ..
            }
        )));
    }

    #[test]
    fn sensor_calibration_saved_while_waiting_does_not_block_reconnect() {
        let (mut runtime, _, rx) = fixture();
        runtime.lost_device().unwrap();
        runtime
            .control(Control::Request(Request {
                id: 1,
                command: Command::SetSensorCalibration {
                    calibration: Box::new(motion_core::motion_config::SensorCalibration {
                        gyro_noise_dps: 0.25,
                        ..Default::default()
                    }),
                },
            }))
            .unwrap();

        assert_eq!(runtime.status.state, "waiting");
        assert!(runtime.engine.is_none());
        assert!(runtime.output.is_none());
        let config = runtime.config.as_ref().unwrap();
        assert_eq!(config.sensor_calibration.gyro_noise_dps, 0.25);
        assert!(rx.try_iter().any(|event| matches!(
            event,
            Event::Calibration { sensor, .. } if sensor.gyro_noise_dps == 0.25
        )));
    }

    #[test]
    fn output_timing_correlates_work_with_the_same_gap_and_ignores_idle_monitoring() {
        let (mut runtime, _, _rx) = fixture();
        let start = Instant::now();
        let period = Duration::from_millis(1);
        runtime.record_flush(start, Duration::from_micros(90), period);
        runtime.interval_work.sdl_poll_us = 2100;
        runtime.record_flush(start + period * 3, Duration::ZERO, period);
        runtime.interval_work.input_work_us = 1500;
        runtime.record_flush(start + period * 5, Duration::ZERO, period);
        runtime.update_timing_stats();
        let stats = &runtime.status.stats;
        assert_eq!(stats.output_long_intervals, 2);
        assert_eq!(stats.output_long_with_slow_poll, 1);
        assert_eq!(stats.output_long_with_slow_input, 1);
        let worst = stats.worst_output_interval.as_ref().unwrap();
        assert_eq!(worst.previous_flush_us, 90);
        assert_eq!(worst.sdl_poll_us, 2100);
        assert_eq!(worst.input_work_us, 0);
        assert_eq!(worst.interval_us, 3000);
        runtime.engine.take();
        runtime.output_overrun = Histogram::default();
        runtime.update_timing_stats();
        assert_eq!(runtime.status.stats.output_overrun_p99_us, 2000);
    }

    #[test]
    fn held_stick_and_flick_emit_at_the_mouse_output_period() {
        for (hz, flick, expected_counts, max_step) in [
            (500, false, 120, 3),
            (500, true, 900, 19),
            (960, false, 120, 2),
            (960, true, 900, 11),
        ] {
            let (mut runtime, _, _rx) = fixture();
            let profile = &mut runtime.config.as_mut().unwrap().profile;
            profile.stick_mouse.enabled = !flick;
            profile.stick_mouse.speed = 1200.0;
            profile.gyro.enabled = flick;
            profile.gyro.counts_per_degree = 10.0;
            profile.gyro.motion.flick.enabled = flick;
            profile.gyro.motion.flick.smooth_ms = 100.0;
            runtime.engine = Some(Engine::new(profile.clone()).unwrap());
            runtime.output = Some(
                Output::Local(Dispatcher::new(Box::new(ObserveSink) as Box<dyn Sink>).with_scheduled_output()),
            );

            let start = Instant::now() - Duration::from_secs(1);
            runtime.last_advance = start;
            let poll_period = Duration::from_millis(2);
            let period = Duration::from_nanos(1_000_000_000 / u64::from(hz));
            let mut schedule = io_schedule::IoSchedule::new(start + period);
            let mut advance = |runtime: &mut Runtime, slot| {
                let deadline = start + period * slot;
                let tick = (hz == 960).then_some(deadline);
                let now = tick.map_or(deadline, |t| t - Duration::from_micros(100));
                let pass = schedule.begin(now, poll_period, period, tick, Duration::ZERO);
                assert!(pass.output_due);
                runtime.output_pass(pass, now).unwrap();
                schedule.flushed(deadline);
                schedule.finish(pass, deadline, tick.map(|t| t + period));
            };
            let axis = |host_ns, value| InputEvent::Axis {
                time: SampleTime {
                    host_ns,
                    sensor_ns: 0,
                },
                index: 2,
                value,
            };
            let slots = hz / 10;
            let slot_ns = period.as_nanos() as u64;
            advance(&mut runtime, 1);
            runtime.input(axis(slot_ns + 1, i16::MAX), false).unwrap();
            let mut previous = 0;
            for slot in 2..=slots + 1 {
                advance(&mut runtime, slot);
                let counts = runtime.output.as_ref().unwrap().mouse_counts()[0];
                if flick {
                    // Native mouse Flick starts at zero on engagement and pays
                    // out a quadratic turn, including sub-counts near its end.
                    let progress = (f64::from(slot - 2) * period.as_secs_f64() / 0.1).min(1.);
                    let expected = expected_counts as f64 * progress * (2. - progress);
                    assert!(counts >= previous && (counts as f64 - expected).abs() <= 1.1,
                        "{hz} Hz slot {slot}: {counts}, expected {expected}");
                } else {
                    assert!((1..=max_step).contains(&(counts - previous)));
                }
                previous = counts;
            }
            assert!(previous.abs_diff(expected_counts) <= 1);

            runtime
                .input(axis(slot_ns * u64::from(slots + 1) + 1, 0), false)
                .unwrap();
            advance(&mut runtime, slots + 2);
            let counts = runtime.output.as_ref().unwrap().mouse_counts()[0];
            assert!(counts.abs_diff(expected_counts) <= 1);
            advance(&mut runtime, slots + 3);
            assert!(runtime.output.as_ref().unwrap().mouse_counts()[0].abs_diff(counts) <= u64::from(flick));
        }
    }

    #[test]
    fn capture_timeout_waits_for_neutral_then_resumes_the_original_session() {
        let (mut runtime, held, rx) = fixture();
        runtime
            .dispatch(Frame {
                mouse_delta: [3.75, -2.5],
                ..Frame::default()
            })
            .unwrap();
        runtime.publish_status();
        let Event::Status { status } = rx.try_recv().unwrap() else {
            panic!("expected observation status");
        };
        assert!(!status.emitting);
        assert_eq!(
            status
                .output_preview
                .unwrap()
                .mouse
                .last()
                .unwrap()
                .position,
            [3, -2]
        );
        runtime.input(down(), false).unwrap();
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        runtime.set_binding_capture(true).unwrap();
        runtime.capture_until = Some(Instant::now() - Duration::from_secs(1));
        runtime.advance_capture(Instant::now()).unwrap();
        assert!(runtime.status.binding_capture);
        assert!(runtime.capture_releasing);
        assert!(held.borrow().is_empty());
        assert!(rx.try_iter().any(|event| matches!(
            event,
            Event::Status { status } if status.binding_capture && status.output_preview.is_none()
        )));
        runtime
            .input(
                InputEvent::Button {
                    time: SampleTime {
                        host_ns: 2,
                        sensor_ns: 2,
                    },
                    index: 0,
                    down: false,
                },
                false,
            )
            .unwrap();
        runtime.advance_capture(Instant::now()).unwrap();
        assert!(!runtime.status.binding_capture);
        assert!(runtime.status.emitting);
        assert!(runtime.status.visibility.active);
        assert_eq!(runtime.config.as_ref().unwrap().profile_id, "combat");
        assert_eq!(*events.borrow(), ["prepare", "verify virtual"]);
        runtime.input(down(), false).unwrap();
        assert!(!held.borrow().is_empty());
    }
    #[test]
    fn outer_ring_layer_uses_base_geometry_when_overriding_its_own_ring() {
        let (mut runtime, _held, _rx) = fixture();
        runtime
            .config
            .as_mut()
            .unwrap()
            .profile
            .layers
            .push(motion_core::layers::Layer {
                id: "outer".into(),
                name: "Outer layer".into(),
                input: "left_stick_outer".into(),
                activation_threshold: 0.5,
                activation_hysteresis: 0.1,
                activation_mode: Default::default(),
                exit_input: None,
                settings: serde_json::from_value(
                    serde_json::json!({"stick_zones":{"left_outer":0.98}}),
                )
                .unwrap(),
                actions: vec![],
                patch: None,
                disabled_inputs: vec![],
            });
        let axis = |value| InputEvent::Axis {
            time: SampleTime {
                host_ns: 1,
                sensor_ns: 1,
            },
            index: 0,
            value,
        };
        runtime.input(axis(30000), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["Outer layer"]);
        assert_eq!(
            runtime
                .engine
                .as_ref()
                .unwrap()
                .profile
                .stick_zones
                .left_outer,
            0.98
        );
        assert_eq!(
            runtime
                .engine
                .as_ref()
                .unwrap()
                .input_value("left_stick_outer"),
            0.
        );
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["Outer layer"]);
        // Input is now source-deadzoned before native ring geometry. This raw
        // travel remains above the base ring's processed hysteresis floor.
        runtime.input(axis(28000), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["Outer layer"]);
        runtime.input(axis(25000), false).unwrap();
        assert!(runtime.status.active_layers.is_empty());
    }
    #[test]
    fn analog_layer_activation_has_release_hysteresis() {
        let (mut runtime, _held, _rx) = fixture();
        runtime
            .config
            .as_mut()
            .unwrap()
            .profile
            .layers
            .push(motion_core::layers::Layer {
                id: "ads".into(),
                name: "ADS".into(),
                input: "left_trigger".into(),
                activation_threshold: 0.5,
                activation_hysteresis: 0.1,
                activation_mode: Default::default(),
                exit_input: None,
                settings: serde_json::from_value(serde_json::json!({"gyro":{"sensitivity":0.4}}))
                    .unwrap(),
                actions: vec![],
                patch: None,
                disabled_inputs: vec![],
            });
        let axis = |value| InputEvent::Axis {
            time: SampleTime {
                host_ns: 1,
                sensor_ns: 1,
            },
            index: 4,
            value,
        };
        runtime.input(axis(16000), false).unwrap();
        assert!(runtime.status.active_layers.is_empty());
        runtime.input(axis(18000), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["ADS"]);
        runtime.input(axis(14000), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["ADS"]);
        runtime.input(axis(12000), false).unwrap();
        assert!(runtime.status.active_layers.is_empty());
    }
    #[test]
    fn binding_capture_keeps_input_and_visibility_and_does_not_emit_recorded_controls() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        assert!(!held.borrow().is_empty());
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        runtime.set_binding_capture(true).unwrap();
        assert!(held.borrow().is_empty());
        runtime.input(down(), false).unwrap();
        assert!(held.borrow().is_empty());
        assert!(runtime.engine.is_some());
        assert!(runtime.config.as_ref().unwrap().emit);
        assert!(runtime.status.visibility.active);
        assert!(events.borrow().is_empty());
        runtime.set_binding_capture(false).unwrap();
        assert!(runtime.capture_releasing);
        assert!(runtime.status.binding_capture);
        runtime
            .input(
                InputEvent::Button {
                    time: SampleTime {
                        host_ns: 2,
                        sensor_ns: 2,
                    },
                    index: 0,
                    down: false,
                },
                false,
            )
            .unwrap();
        assert!(held.borrow().is_empty());
        runtime.stop("F12 during capture").unwrap();
        assert_eq!(*events.borrow(), ["restore"]);
    }
    #[test]
    fn held_layers_restore_settings_and_keep_shared_ads_output_without_reopening_devices() {
        let (mut runtime, held, _rx) = fixture();
        let mut base = runtime.config.as_ref().unwrap().profile.clone();
        base.actions = vec![motion_core::profile::Action {
            id: None,
            cycle: false,
            name: "ADS".into(),
            input: "left_shoulder".into(),
            output: "mouse:right".into(),
            threshold: 0.5,
            repeat_ms: None,
            trigger: Default::default(),
            trigger_ms: 250,
            sustain: true,
            turbo_ms: None,
            allow_simultaneous: false,
            haptic: Default::default(), layer_cues: Default::default(),
            chord_wait_ms: 80,
            start_delay_ms: 0,
            end_delay_ms: 0,
            toggle: false,
        }];
        let sensitivity = base.gyro.sensitivity;
        base.layers.push(motion_core::layers::Layer {
            activation_threshold: 0.5,
            activation_hysteresis: 0.1,
            activation_mode: Default::default(),
            exit_input: None,
            id: "ads".into(),
            name: "ADS layer".into(),
            input: "left_shoulder".into(),
            settings: serde_json::from_value(serde_json::json!({"gyro":{"sensitivity":0.5}}))
                .unwrap(),
            actions: vec![],
            patch: None,
            disabled_inputs: vec![],
        });
        runtime.config.as_mut().unwrap().profile = base.clone();
        runtime.engine = Some(Engine::new(base).unwrap());
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        let shoulder = |down| InputEvent::Button {
            time: SampleTime {
                host_ns: 2,
                sensor_ns: 2,
            },
            index: 9,
            down,
        };
        runtime.input(shoulder(true), false).unwrap();
        assert_eq!(
            runtime.engine.as_ref().unwrap().profile.gyro.sensitivity,
            0.5
        );
        assert_eq!(runtime.status.active_layers, ["ADS layer"]);
        assert!(held.borrow().contains("mouse:right"));
        runtime.input(shoulder(false), false).unwrap();
        assert_eq!(
            runtime.engine.as_ref().unwrap().profile.gyro.sensitivity,
            sensitivity
        );
        assert!(held.borrow().is_empty());
        assert!(runtime.status.active_layers.is_empty());
        assert!(events.borrow().is_empty());
        assert!(runtime.status.visibility.active);
    }
    #[test]
    fn layer_can_replace_its_own_base_action_without_retriggering_or_leaking_output() {
        let (mut runtime, held, _rx) = fixture();
        let mut base = runtime.config.as_ref().unwrap().profile.clone();
        base.actions = serde_json::from_value(serde_json::json!([{
            "id":"aim", "name":"Aim", "input":"left_shoulder", "output":"mouse:right"
        }])).unwrap();
        base.layers = serde_json::from_value(serde_json::json!([{
            "id":"scope", "name":"Scope", "input":"action:aim",
            "actions":[{"name":"Alternate", "input":"left_shoulder", "output":"key:SPACE"}]
        }])).unwrap();
        base.validate().unwrap();
        runtime.engine = Some(Engine::from_base_profile(&base).unwrap());
        runtime.config.as_mut().unwrap().profile = base;
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        let shoulder = |down, ms| InputEvent::Button {
            time: SampleTime { host_ns: ms * 1_000_000, sensor_ns: ms * 1_000_000 },
            index: 9,
            down,
        };
        runtime.input(shoulder(true, 1u64), false).unwrap();
        assert_eq!(runtime.status.active_layers, ["Scope"]);
        assert!(held.borrow().contains("key:SPACE"));
        assert!(!held.borrow().contains("mouse:right"));
        for ms in 2..10 {
            runtime.engine.as_mut().unwrap().advance_input(ms * 1_000_000);
            assert!(!runtime.sync_layers().unwrap());
        }
        runtime.input(shoulder(false, 10), false).unwrap();
        assert!(runtime.status.active_layers.is_empty());
        assert!(held.borrow().is_empty());
        assert!(events.borrow().is_empty());
    }
    struct FakeVisibility {
        events: Rc<RefCell<Vec<&'static str>>>,
        held: Rc<RefCell<BTreeSet<String>>>,
        absent: bool,
        fail_verify: bool,
        fail_release: bool,
    }
    impl VisibilityLease for FakeVisibility {
        fn acquire(&mut self, _: &str, _: Option<&str>, _: &[String]) -> Result<Option<VisibilityStatus>> {
            self.events.borrow_mut().push("hide");
            Ok((!self.absent).then(|| VisibilityStatus {
                requested: true,
                active: true,
                hidden_paths: vec!["physical".into()],
                probe_exempt: None,
                error: None,
            }))
        }
        fn preparing(&mut self) -> Result<()> {
            self.events.borrow_mut().push("prepare");
            Ok(())
        }
        fn verify(&mut self, _: Vec<String>, _: bool) -> Result<()> {
            self.events.borrow_mut().push("verify virtual");
            if self.fail_verify {
                bail!("virtual output masked")
            }
            Ok(())
        }
        fn heartbeat(&mut self) -> Result<Option<VisibilityStatus>> {
            Ok(None)
        }
        fn release(&mut self) -> Result<VisibilityStatus> {
            assert!(
                self.held.borrow().is_empty(),
                "physical controller exposed before keys were released"
            );
            self.events.borrow_mut().push("restore");
            if self.fail_release {
                bail!("driver busy")
            }
            Ok(VisibilityStatus::default())
        }
        fn recover(&mut self) -> Result<VisibilityStatus> {
            self.release()
        }
    }
    fn automatic(
        runtime: &mut Runtime,
        held: Rc<RefCell<BTreeSet<String>>>,
        absent: bool,
        fail_verify: bool,
        fail_release: bool,
    ) -> Rc<RefCell<Vec<&'static str>>> {
        let events = Rc::new(RefCell::new(vec![]));
        runtime.visibility = Box::new(FakeVisibility {
            events: events.clone(),
            held,
            absent,
            fail_verify,
            fail_release,
        });
        runtime.config.as_mut().unwrap().emit = true;
        runtime.config.as_mut().unwrap().auto_hide = true;
        runtime.status.visibility = VisibilityStatus {
            requested: true,
            active: !absent,
            hidden_paths: vec!["physical".into()],
            probe_exempt: None,
            error: None,
        };
        events
    }
    #[test]
    fn disconnect_keeps_physical_hiding_until_full_stop_and_releases_outputs_first() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        assert!(!held.borrow().is_empty());
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        runtime.lost_device().unwrap();
        assert!(held.borrow().is_empty());
        assert!(runtime.status.visibility.active);
        assert_eq!(runtime.status.state, "waiting");
        assert!(events.borrow().is_empty());
        runtime.stop("F12").unwrap();
        assert_eq!(*events.borrow(), ["restore"]);
        assert!(!runtime.status.visibility.active);
    }
    #[test]
    fn stopping_can_keep_input_connected_and_a_later_unplug_stays_idle() {
        let (mut runtime, held, rx) = fixture();
        runtime.status.device = Some(Device {
            id: 42,
            name: "Selected controller".into(),
            vendor: 0,
            product: 0,
            path: "physical#MI_02".into(),
            gameinput_container: None, apex_input: None,
            origin: InputOrigin::Physical,
            gyro: true,
            gamepad: true,
            accelerometer: true,
            touchpads: 0,
            rumble: false,
            lightbar: false,
            buttons: vec!["south".into()],
            open_error: None,
        });
        runtime.input(down(), false).unwrap();
        let events = automatic(&mut runtime, held.clone(), false, false, false);
        assert!(!held.borrow().is_empty());
        runtime.finish_session("Stopped", true).unwrap();
        assert_eq!(runtime.status.state, "idle");
        assert_eq!(runtime.status.device.as_ref().unwrap().id, 42);
        assert!(runtime.status.buttons[0]);
        assert!(!runtime.status.emitting);
        assert!(runtime.config.is_none() && runtime.engine.is_none() && runtime.output.is_none());
        assert_eq!(*events.borrow(), ["restore"]);

        runtime.lost_device().unwrap();
        assert_eq!(runtime.status.state, "idle");
        assert!(runtime.status.device.is_none());
        assert!(!runtime.status.buttons[0]);
        assert_eq!(*events.borrow(), ["restore"]);
        assert!(
            matches!(rx.try_recv().unwrap(), Event::Status { status } if status.device.is_none())
        );
    }
    #[test]
    fn start_publishes_only_the_new_session_state() {
        let (mut runtime, _, rx) = fixture();
        let config = runtime.config.as_ref().unwrap().clone();
        runtime
            .control(Control::Request(Request {
                id: 1,
                command: Command::Start {
                    config: Box::new(config),
                },
            }))
            .unwrap();
        assert!(matches!(
            rx.try_recv().unwrap(),
            Event::Status { status } if status.state == "waiting"
        ));
        assert!(matches!(
            rx.try_recv().unwrap(),
            Event::Reply { id: 1, ok: true, .. }
        ));
        assert!(rx.try_recv().is_err());
    }
    #[test]
    fn output_is_verified_during_profile_reprepare_and_before_emission() {
        let (mut runtime, held, _rx) = fixture();
        let events = automatic(&mut runtime, held, false, false, false);
        runtime.prepare_engine().unwrap();
        runtime.config.as_mut().unwrap().profile.gyro.sensitivity = 2.;
        runtime.prepare_engine().unwrap();
        assert_eq!(
            *events.borrow(),
            ["prepare", "verify virtual", "prepare", "verify virtual"]
        );
        assert!(runtime.status.visibility.active);
    }
    #[test]
    fn masked_virtual_output_faults_and_restores_physical_after_releasing_keys() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        let events = automatic(&mut runtime, held.clone(), false, true, false);
        let error = runtime.prepare_engine().unwrap_err();
        runtime.fault(error.to_string());
        assert_eq!(*events.borrow(), ["prepare", "verify virtual", "restore"]);
        assert!(!runtime.status.emitting);
        assert!(held.borrow().is_empty());
        assert!(!runtime.status.visibility.active);
        assert_eq!(runtime.status.state, "faulted");
    }
    #[test]
    fn absent_controller_waits_without_sdl_or_new_hide_rules() {
        let (mut runtime, held, _rx) = fixture();
        let events = automatic(&mut runtime, held, true, false, false);
        runtime.close_output().unwrap();
        runtime.engine.take();
        runtime.discover().unwrap();
        assert_eq!(runtime.status.state, "waiting");
        assert!(!runtime.status.visibility.active);
        assert!(runtime.sdl.is_none());
        assert_eq!(*events.borrow(), ["hide"]);
    }
    #[test]
    fn eof_and_drop_restore_the_lease_and_failed_restore_stays_visible_for_retry() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        let events = automatic(&mut runtime, held.clone(), false, false, true);
        assert!(runtime.control(Control::Closed).is_err());
        assert!(runtime
            .status
            .visibility
            .error
            .as_deref()
            .unwrap()
            .contains("driver busy"));
        assert!(!runtime.status.visibility.requested);
        assert!(held.borrow().is_empty());
        runtime.visibility = Box::new(FakeVisibility {
            events: events.clone(),
            held,
            absent: false,
            fail_verify: false,
            fail_release: false,
        });
        drop(runtime);
        assert_eq!(*events.borrow(), ["restore", "restore"]);
    }
    #[test]
    fn ui_navigation_releases_mapping_and_uses_a_blank_observer_without_a_profile_watch() {
        let (mut runtime, held, _rx) = fixture();
        runtime
            .input(
                InputEvent::Button {
                    time: SampleTime {
                        host_ns: 1_000_000,
                        sensor_ns: 0,
                    },
                    index: 0,
                    down: true,
                },
                false,
            )
            .unwrap();
        assert!(!held.borrow().is_empty());
        runtime
            .control(Control::Request(Request {
                id: 42,
                command: Command::Navigate {
                    flydigi_input: Default::default(),
                    device_path: "test://absent".into(),
                },
            }))
            .unwrap();
        assert!(held.borrow().is_empty());
        assert!(runtime.status.ui_navigation);
        assert!(runtime.status.profile_id.is_none());
        let config = runtime.config.as_ref().unwrap();
        assert!(!config.emit);
        assert!(!config.profile.gyro.enabled);
        assert!(config.profile.actions.is_empty());
        assert!(runtime.watch.lock().unwrap().is_none());
        assert!(runtime.output.is_none());
    }
    #[test]
    fn navigation_telemetry_keeps_fast_taps_and_clears_on_disconnect() {
        let (mut runtime, _held, _rx) = fixture();
        let event = |down| InputEvent::Button {
            time: SampleTime {
                host_ns: 1_000_000,
                sensor_ns: 0,
            },
            index: 0,
            down,
        };
        runtime.input(event(true), true).unwrap();
        assert_eq!(runtime.status.navigation_serial, 0);
        runtime.input(event(false), false).unwrap();
        runtime.input(event(true), false).unwrap();
        runtime.input(event(false), false).unwrap();
        assert_eq!(runtime.status.navigation_serial, 1);
        assert_eq!(runtime.status.navigation_events.len(), 1);
        assert!(runtime.status.navigation_held.is_empty());
        runtime.lost_device().unwrap();
        assert!(runtime.status.navigation_events.is_empty());
        assert!(runtime.status.navigation_held.is_empty());
    }
    struct Recording(Rc<RefCell<BTreeSet<String>>>);
    impl Sink for Recording {
        fn button(&mut self, name: &str, down: bool) -> Result<()> {
            if down {
                self.0.borrow_mut().insert(name.into());
            } else {
                self.0.borrow_mut().remove(name);
            }
            Ok(())
        }
        fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
            Ok(())
        }
        fn gamepad(&mut self, _: PadState) -> Result<()> {
            Ok(())
        }
    }
    #[test]
    fn mapping_shortcut_uses_real_edges_in_idle_and_running() {
        let (mut runtime, _, _rx) = fixture();
        runtime.navigation.bindings.start_pad = Some([0, 1]);
        runtime.navigation.bindings.stop_pad = Some([1, 0]);
        runtime.status.buttons[1] = true;
        runtime.status.state = "idle".into();
        runtime.status.emitting = false;
        runtime.input(down(), true).unwrap();
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.mapping_shortcut_serial, 0);
        runtime.status.buttons[0] = false;
        runtime.input(down(), false).unwrap();
        assert!(runtime.status.mapping_shortcut_start);
        runtime.status.state = "running".into();
        runtime.status.emitting = true;
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.mapping_shortcut_serial, 1);
        runtime.status.buttons[0] = false;
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.mapping_shortcut_serial, 2);
        assert!(!runtime.status.mapping_shortcut_start);
    }

    #[test]
    fn pad_shortcut_keeps_every_raw_tap_without_status_polling_or_profile_engine_ownership() {
        let (mut runtime, _, _rx) = fixture();
        runtime
            .set_pad_shortcuts(vec![PadShortcut {
                input: "south".into(),
                target: "aim".into(),
            }])
            .unwrap();
        runtime.track_pad_shortcut(true);
        for _ in 0..2 {
            runtime.input(down(), false).unwrap();
            runtime
                .input(
                    InputEvent::Button {
                        time: SampleTime {
                            host_ns: 2,
                            sensor_ns: 2,
                        },
                        index: 0,
                        down: false,
                    },
                    false,
                )
                .unwrap();
        }
        assert_eq!(runtime.status.pad_shortcut_serial, 2);
        runtime.status.binding_capture = true;
        runtime.track_pad_shortcut(true);
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.pad_shortcut_serial, 2);
        runtime.status.binding_capture = false;
        runtime.track_pad_shortcut(true);
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.pad_shortcut_serial, 2);
        assert_eq!(runtime.status.pad_shortcut_baseline, 2);
    }

    #[test]
    fn controller_shortcuts_keep_rule_order_across_edges_and_rebase_on_replacement() {
        let (mut runtime, _, _rx) = fixture();
        let bindings = [("east", "menu"), ("south+east", "aim"), ("west", "map")]
            .map(|(input, target)| PadShortcut {
                input: input.into(),
                target: target.into(),
            });
        runtime.set_pad_shortcuts(bindings.to_vec()).unwrap();
        runtime.track_pad_shortcut(true);
        let button = |index, down| InputEvent::Button {
            time: SampleTime {
                host_ns: 10,
                sensor_ns: 0,
            },
            index,
            down,
        };
        for (index, pressed) in [(0, true), (1, true), (1, false), (0, false), (2, true)] {
            runtime.input(button(index, pressed), false).unwrap();
        }
        assert_eq!(
            runtime.status.pad_shortcut_events,
            [
                PadShortcutEvent {
                    serial: 1,
                    index: 1,
                },
                PadShortcutEvent {
                    serial: 2,
                    index: 2,
                },
            ]
        );
        let mut invalid = bindings.to_vec();
        invalid[1].input.clear();
        assert!(runtime.set_pad_shortcuts(invalid).is_err());
        assert_eq!(runtime.status.pad_shortcuts, bindings);
        assert_eq!(runtime.status.pad_shortcut_events.len(), 2);

        runtime.set_pad_shortcuts(vec![bindings[2].clone()]).unwrap();
        runtime.track_pad_shortcut(true);
        runtime.input(button(2, true), false).unwrap();
        assert!(runtime.status.pad_shortcut_events.is_empty());
        assert_eq!(runtime.status.pad_shortcut_baseline, 2);
        runtime.input(button(2, false), false).unwrap();
        runtime.input(button(2, true), false).unwrap();
        assert_eq!(
            runtime.status.pad_shortcut_events,
            [PadShortcutEvent {
                serial: 3,
                index: 0,
            }]
        );
    }

    #[test]
    fn outer_shortcut_uses_base_geometry_and_capture_keeps_the_outer_edge() {
        use motion_core::profile::StickRegion::{Inner, Outer};
        let (mut runtime, held, _rx) = fixture();
        let mut active = runtime.config.as_ref().unwrap().profile.clone();
        active.stick_zones.left_outer = 0.99;
        runtime
            .engine
            .as_mut()
            .unwrap()
            .apply_layer(active)
            .unwrap();
        runtime
            .set_pad_shortcuts(vec![
                PadShortcut { input: "left_stick_outer".into(), target: "aim".into() },
                PadShortcut { input: "left_stick_outer_right".into(), target: "right".into() },
            ])
            .unwrap();
        let axis = |value: f32| InputEvent::Axis {
            time: SampleTime {
                host_ns: 10,
                sensor_ns: 0,
            },
            index: 0,
            value: (value * 32767.0) as i16,
        };
        runtime.track_pad_shortcut(true);
        runtime.input(axis(0.75), false).unwrap();
        assert_eq!(runtime.status.stick_regions[0], Inner);
        assert_eq!(runtime.status.pad_shortcut_serial, 0);
        runtime.input(axis(0.95), false).unwrap();
        assert_eq!(runtime.status.stick_regions[0], Outer);
        assert_eq!(runtime.status.pad_shortcut_events.last().unwrap().index, 1);
        assert_eq!(
            runtime
                .engine
                .as_ref()
                .unwrap()
                .input_value("left_stick_outer"),
            0.
        );
        runtime.track_pad_shortcut(true);
        runtime.input(axis(0.86), false).unwrap();
        assert_eq!(runtime.status.stick_regions[0], Outer);
        assert_eq!(runtime.status.pad_shortcut_serial, 1);
        runtime.input(axis(0.75), false).unwrap();
        runtime.input(axis(0.95), false).unwrap();
        assert_eq!(runtime.status.pad_shortcut_serial, 2);

        runtime.input(axis(0.), false).unwrap();
        runtime.set_binding_capture(true).unwrap();
        for value in [0.75, 0.95, 0.75, 0.] {
            runtime.input(axis(value), false).unwrap();
        }
        assert_eq!(
            runtime.status.pad_region_capture.chord,
            ["left_stick_outer"]
        );
        assert_eq!(runtime.status.pad_outer_capture.chord, ["left_stick_outer_right"]);
        runtime.input(down(), false).unwrap();
        runtime.input(axis(-0.95), false).unwrap();
        runtime.input(axis(0.), false).unwrap();
        assert_eq!(runtime.status.pad_outer_capture.chord, ["south", "left_stick_outer_left"]);
        assert_eq!(runtime.status.pad_shortcut_serial, 2);
        assert!(held.borrow().is_empty());
    }

    #[test]
    fn touch_contact_can_complete_a_switch_chord_and_release_rearms_it() {
        let (mut runtime, _, _rx) = fixture();
        runtime
            .set_pad_shortcuts(vec![PadShortcut {
                input: "south+touch1".into(),
                target: "aim".into(),
            }])
            .unwrap();
        runtime.track_pad_shortcut(true);
        runtime.input(down(), false).unwrap();
        assert_eq!(runtime.status.pad_shortcut_serial, 0);
        for active in [true, true, false, true] {
            runtime
                .input(
                    InputEvent::Touch {
                        pressure: 0.,
                        time: SampleTime {
                            host_ns: 10,
                            sensor_ns: 0,
                        },
                        pad: 0,
                        finger: 0,
                        active,
                        x: 0.5,
                        y: 0.5,
                    },
                    false,
                )
                .unwrap();
        }
        assert_eq!(runtime.status.pad_shortcut_serial, 2);
    }
    fn fixture() -> (
        Runtime,
        Rc<RefCell<BTreeSet<String>>>,
        mpsc::Receiver<Event>,
    ) {
        let (tx, rx) = mpsc::sync_channel(128);
        let mut runtime = Runtime::new(PathBuf::new(), Publisher(tx), Arc::new(Mutex::new(None)));
        let profile = parse_profile(include_str!("../../../examples/keyboard-mouse.toml")).unwrap();
        let held = Rc::new(RefCell::new(BTreeSet::new()));
        runtime.config = Some(RunConfig {
            dualsense_speaker_volume: motion_core::protocol::default_speaker_volume(),
            profile_id: "combat".into(),
            profile: profile.clone(),
            profile_file: "combat.toml".into(),
            device_path: "physical#MI_02".into(),
            emit: false,
            auto_hide: false,
            hide_target: None,
            hide_interfaces: vec![],
            flydigi_input: Default::default(),
            steam_controller: false,
            mouse_display_sync: false,
            io_rates: Default::default(),
            bias: [0.0; 3],
            sensor_calibration: Default::default(),
        });
        runtime.engine = Some(Engine::new(profile).unwrap());
        runtime.output = Some(Output::Local(Dispatcher::new(Box::new(Recording(held.clone())))));
        runtime.status.state = "observing".into();
        runtime.status.profile_id = Some("combat".into());
        (runtime, held, rx)
    }
    fn mock_xbox_status() -> GamepadStatus {
        GamepadStatus {
            target: GamepadTarget::Xbox360,
            backend: motion_core::output::GamepadBackend::HidMaestro,
            connected: true,
            player_index: Some(0),
            sensor_queue_drops: None,
            protected_devices: Vec::new(),
        }
    }

    const SCAN_TARGET: curve_probe::ScanTarget = curve_probe::ScanTarget { hwnd: 1, pid: 42, expires_ms: 1200 };

    fn curve_fixture() -> (Runtime, Rc<RefCell<Vec<PadState>>>, mpsc::Receiver<Event>) {
        struct PadLog(Rc<RefCell<Vec<PadState>>>);
        impl Sink for PadLog {
            fn gamepad_status(&self) -> Option<GamepadStatus> { Some(mock_xbox_status()) }
            fn button(&mut self, _: &str, _: bool) -> Result<()> { panic!("unexpected button") }
            fn mouse(&mut self, _: i32, _: i32) -> Result<()> { panic!("unexpected mouse") }
            fn gamepad(&mut self, pad: PadState) -> Result<()> {
                self.0.borrow_mut().push(pad);
                Ok(())
            }
        }
        let (mut r, _, _rx) = fixture();
        let pads = Rc::new(RefCell::new(Vec::new()));
        r.output = Some(Output::Local(Dispatcher::new(Box::new(PadLog(pads.clone())))));
        r.sdl = Some(Capture::simulated(Instant::now()));
        r.status.device = Some(Device {
            id: 42, name: "Synthetic".into(), vendor: 0, product: 0,
            path: "mock".into(), gameinput_container: None, apex_input: None, origin: InputOrigin::Physical,
            gyro: false, gamepad: true, accelerometer: false, touchpads: 0,
            rumble: false, lightbar: false, buttons: vec![], open_error: None,
        });
        let config = r.config.as_mut().unwrap();
        config.emit = true;
        config.profile.virtual_gamepad = GamepadTarget::Xbox360;
        r.engine = Some(Engine::new(config.profile.clone()).unwrap());
        r.status.state = "running".into();
        r.status.emitting = true;
        (r, pads, _rx)
    }

    #[test]
    fn curve_probe_round_trip_cancel_and_release_with_simulated_input() {
        use motion_core::protocol::{CurveProbePhase, LinearityTest};
        let (mut r, pads, _rx) = curve_fixture();
        let rev = r.status.revision;
        let id = CalibrationSessionId::nil();
        r.set_calibration_controls(id, rev, true, true, false).unwrap();
        assert!(r.start_curve_sample(id, rev, 1, 100, None, false, SCAN_TARGET).is_err());
        let test = LinearityTest { speeds: [60, 30], repeats: 1, compensated: false, reverse: false };
        r.status.axes[0] = 0.6;
        r.start_linearity_test(id, rev, 1, test).unwrap();
        assert!(pads.borrow().last().unwrap().right_x > 0);
        for sign in [0, -1, 0] {
            r.curve_probe.as_mut().unwrap().deadline = Some(Instant::now());
            r.expire_curve_probe().unwrap();
            let pad = *pads.borrow().last().unwrap();
            assert!(pad.left_x > 0);
            assert_eq!(pad.right_x.signum(), sign);
        }
        assert_eq!(r.curve_probe.unwrap().status.phase, CurveProbePhase::Finished);
        assert!(r.start_linearity_test(id, rev, 1, test).is_err());
        r.start_linearity_test(id, rev, 2, test).unwrap();
        r.cancel_curve_probe(id).unwrap();
        r.curve_output_pass().unwrap();
        assert_eq!(pads.borrow().last().unwrap().right_x, 0);
        assert_eq!(r.curve_probe.unwrap().status.phase, CurveProbePhase::Interrupted);
        r.start_linearity_test(id, rev, 3, test).unwrap();
        r.set_calibration_controls(id, rev, false, true, false).unwrap();
        assert!(r.curve_probe.is_none() && r.calibration_controls.is_none());
        assert_eq!(pads.borrow().last().unwrap().left_x, 0);
        assert_eq!(pads.borrow().last().unwrap().right_x, 0);
    }

    #[test]
    fn curve_scan_enforces_raw_single_leg_deadlines_and_session_ownership() {
        use motion_core::protocol::{CurveProbePhase as Phase, LinearityTest, CURVE_SAMPLE_MS, CURVE_SCAN_LEVELS};
        let (mut r, pads, _rx) = curve_fixture();
        let rev = r.status.revision;
        let id = CalibrationSessionId::nil();
        for axis in 0..4 {
            r.status.axes[axis] = -0.5;
            assert!(r.set_calibration_controls(id, rev, true, true, true).is_err());
            assert!(r.curve_probe.is_none() && r.calibration_controls.is_none());
            r.status.axes[axis] = 0.;
        }
        r.status.axes[0] = -0.05; // Real stick drift must never move the player.
        r.set_calibration_controls(id, rev, true, true, true).unwrap();
        assert_eq!(r.curve_probe.unwrap().status.phase, Phase::Ready);
        let test = LinearityTest { speeds: [60, 30], repeats: 1, compensated: false, reverse: false };
        assert!(r.start_linearity_test(id, rev, 1, test).is_err());
        assert!(r.start_curve_sample(id, rev, 1, 99, None, false, SCAN_TARGET).is_err());
        assert!(r.start_curve_sample(id, rev + 1, 1, 100, None, false, SCAN_TARGET).is_err());
        assert!(r.start_curve_sample(CalibrationSessionId::from_u128(1), rev, 1, 100, None, false, SCAN_TARGET).is_err());
        let mut push = 0;
        for percent in CURVE_SCAN_LEVELS {
            for reverse in [false, true] {
                push += 1;
                let before = Instant::now();
                r.start_curve_sample(id, rev, push, percent, None, reverse, SCAN_TARGET).unwrap();
                let probe = r.curve_probe.unwrap();
                assert_eq!(probe.status.phase, Phase::Turning);
                let duration = Duration::from_millis(CURVE_SAMPLE_MS);
                assert!((before + duration..=Instant::now() + duration).contains(&probe.deadline.unwrap()));
                assert!(r.start_curve_sample(id, rev, push + 1, percent, None, reverse, SCAN_TARGET).is_err());
                assert_eq!(r.curve_probe.unwrap().deadline, probe.deadline);
                r.curve_axis(1, false).unwrap();
                r.curve_output_pass().unwrap();
                let travel = f32::from(percent) / if reverse { -100. } else { 100. };
                let right_x = motion_core::engine::axis_to_i16(travel);
                assert_eq!(*pads.borrow().last().unwrap(), PadState { right_x, ..PadState::default() });
                r.curve_probe.as_mut().unwrap().deadline = Some(Instant::now());
                r.expire_curve_probe().unwrap();
                let probe = r.curve_probe.unwrap();
                assert_eq!(probe.status.phase, Phase::Finished);
                assert!(probe.deadline.is_none());
                assert_eq!(*pads.borrow().last().unwrap(), PadState::default());
                assert!(r.start_curve_sample(id, rev, push, percent, None, reverse, SCAN_TARGET).is_err());
            }
        }
    }

    #[test]
    fn curve_scan_verification_uses_precise_inverse_travel_once() {
        use motion_core::stick_response::{ResponsePoint, RightStickCurve};
        let (mut r, pads, _rx) = curve_fixture();
        let rev = r.status.revision;
        let id = CalibrationSessionId::nil();
        r.set_calibration_controls(id, rev, true, true, true).unwrap();
        let count = pads.borrow().len();
        for invalid in [f32::NAN, f32::INFINITY, -0.01, 1.01] {
            assert!(r.start_curve_sample(id, rev, 1, 50, Some(invalid), false, SCAN_TARGET).is_err());
            assert_eq!(r.curve_probe.unwrap().status.push, 0);
        }
        assert_eq!(pads.borrow().len(), count);
        let curve = RightStickCurve {
            enabled: true,
            points: vec![ResponsePoint(0., 0., 1.), ResponsePoint(0.5, 0.2, 1.), ResponsePoint(1., 1., 1.)],
            ..Default::default()
        };
        curve.validate().unwrap();
        let travel = curve.compensation_travel(0.5);
        assert!((travel - 0.6875).abs() < 1e-6);
        for (push, reverse) in [(1, false), (2, true)] {
            r.start_curve_sample(id, rev, push, 50, Some(travel), reverse, SCAN_TARGET).unwrap();
            r.curve_output_pass().unwrap();
            let right_x = motion_core::engine::axis_to_i16(if reverse { -0.6875 } else { 0.6875 });
            assert_eq!(*pads.borrow().last().unwrap(), PadState { right_x, ..PadState::default() });
            r.curve_probe.as_mut().unwrap().deadline = Some(Instant::now());
            r.expire_curve_probe().unwrap();
            assert_eq!(*pads.borrow().last().unwrap(), PadState::default());
        }
    }

    #[test]
    fn curve_scan_rejects_stale_foreground_and_stops_when_focus_changes() {
        use curve_probe::ScanTarget;
        use motion_core::protocol::CurveProbePhase as Phase;
        let (mut r, pads, _rx) = curve_fixture();
        let rev = r.status.revision;
        let id = CalibrationSessionId::nil();
        r.set_calibration_controls(id, rev, true, true, true).unwrap();
        for invalid in [
            ScanTarget { expires_ms: 1000, ..SCAN_TARGET },
            ScanTarget { expires_ms: 1201, ..SCAN_TARGET },
            ScanTarget { pid: 17, ..SCAN_TARGET },
            ScanTarget { hwnd: 17, ..SCAN_TARGET },
        ] {
            assert!(r.start_curve_sample(id, rev, 1, 100, None, false, invalid).is_err());
            assert_eq!(r.curve_probe.unwrap().status.phase, Phase::Ready);
        }
        r.start_curve_sample(id, rev, 1, 100, None, false, SCAN_TARGET).unwrap();
        let (target, last) = r.curve_probe.as_mut().unwrap().focus_check.as_mut().unwrap();
        target.hwnd = 17;
        *last = Instant::now() - Duration::from_millis(16);
        r.expire_curve_probe().unwrap();
        assert_eq!(r.curve_probe.unwrap().status.phase, Phase::Interrupted);
        assert_eq!(*pads.borrow().last().unwrap(), PadState::default());
        assert!(r.start_curve_sample(id, rev, 2, 100, None, true, SCAN_TARGET).is_err());
    }

    #[test]
    fn curve_scan_interrupt_is_terminal_even_between_samples() {
        use motion_core::protocol::CurveProbePhase as Phase;
        for turning in [true, false] {
            for action in ["back", "left", "right", "resync", "release"] {
                let (mut r, pads, _rx) = curve_fixture();
                let rev = r.status.revision;
                let id = CalibrationSessionId::nil();
                r.set_calibration_controls(id, rev, true, true, true).unwrap();
                r.start_curve_sample(id, rev, 1, 100, None, false, SCAN_TARGET).unwrap();
                if !turning {
                    r.curve_probe.as_mut().unwrap().deadline = Some(Instant::now());
                    r.expire_curve_probe().unwrap();
                }
                let time = SampleTime { host_ns: r.calibration_controls.as_ref().unwrap().armed_ns + 1, sensor_ns: 0 };
                match action {
                    "back" => r.input(InputEvent::Button { index: 1, down: true, time }, false).unwrap(),
                    "left" | "right" => {
                        let index = if action == "left" { 0 } else { 3 };
                        r.input(InputEvent::Axis { index, value: -15000, time }, false).unwrap();
                    }
                    "resync" => r.begin_input_resync().unwrap(),
                    _ => r.set_calibration_controls(id, rev, false, true, true).unwrap(),
                }
                assert_eq!(*pads.borrow().last().unwrap(), PadState::default());
                if action != "release" {
                    assert_eq!(r.curve_probe.unwrap().status.phase, Phase::Interrupted);
                    assert!(r.curve_probe.unwrap().deadline.is_none());
                    assert!(r.start_curve_sample(id, rev, 2, 50, None, true, SCAN_TARGET).is_err());
                    r.set_calibration_controls(id, rev, false, true, true).unwrap();
                    if matches!(action, "left" | "right") {
                        assert_eq!(r.curve_probe.unwrap().status.phase, Phase::Returning);
                        r.status.axes.fill(0.);
                        r.expire_curve_probe().unwrap();
                    }
                }
                assert!(r.curve_probe.is_none() && r.calibration_controls.is_none());
            }
        }
    }

    #[test]
    fn binding_cue_without_a_virtual_pad_expires_and_capture_suppresses_it() {
        use motion_core::profile::CueStrength;
        let (mut runtime, _, _rx) = fixture();
        runtime.status.emitting = true;
        runtime.engine.as_mut().unwrap().pending_haptic = CueStrength::Medium;
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [CueStrength::Medium.level(); 2]);
        runtime.cue_until = Some(Instant::now());
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.; 2]);
        runtime.status.binding_capture = true;
        runtime.engine.as_mut().unwrap().pending_haptic = CueStrength::High;
        runtime.update_feedback();
        assert!(runtime.cue_until.is_none());
    }

    #[test]
    fn adaptive_feedback_layer_preserves_game_feedback() {
        let (mut runtime, _, _rx) = fixture();
        let mut base = runtime.config.as_ref().unwrap().profile.clone();
        base.layers = serde_json::from_value(serde_json::json!([{
            "id":"custom", "name":"Custom", "input":"left_shoulder",
            "settings":{"feedback":{"right_trigger":{"mode":"vibration","frequency":35}}}
        }])).unwrap();
        base.validate().unwrap();
        let engine = runtime.engine.as_mut().unwrap();
        let layers = &mut runtime.layer_activation;
        assert!(!layers.apply(&base, &[0], engine).unwrap());
        assert_eq!(engine.profile.feedback.right_trigger.frequency, 35);
        assert_eq!(engine.profile.feedback.left_trigger, base.feedback.left_trigger);
        assert!(!layers.apply(&base, &[], engine).unwrap());
        assert_eq!(engine.profile.feedback, base.feedback);
    }

    #[test]
    fn adaptive_feedback_unsaved_preview_and_timeout() {
        use motion_core::adaptive::{Preview,Mode};
        let (mut r, _, _rx) = fixture();
        r.sdl = Some(Capture::simulated(Instant::now()));
        r.status.device = Some(Device {
            id: 42, name: "Simulated DS".into(), vendor: 0x054c, product: 0x0ce6,
            path: "mock".into(), gameinput_container: None, apex_input: None, origin: InputOrigin::Physical,
            gyro: true, gamepad: true, accelerometer: true, touchpads: 0,
            rumble: false, lightbar: false, buttons: vec![], open_error: None,
        });
        let rev = r.status.revision;
        let mut draft: Box<Preview> = serde_json::from_value(serde_json::json!({
            "right":{"mode":"click","sync":"both"},"left":{},
            "stages":{"soft_threshold":0.4},"input":{"rtrig_max":0.7}
        })).unwrap();
        let take = |r: &Runtime| r.sdl.as_ref().unwrap().take_effects();
        assert!(r.preview_triggers(rev+1,1,true,Some(draft.clone())).is_err());
        r.preview_triggers(rev,1,true,Some(draft.clone())).unwrap();
        assert!(r.output_paused());
        r.update_feedback();
        let report=take(&r)[0].report;
        assert_eq!(&report[10..13], &[0x25,0x88,0]);
        draft.right.mode=Mode::Vibration;
        r.preview_triggers(rev,1,false,Some(draft.clone())).unwrap();
        r.update_feedback();
        assert_eq!(take(&r)[0].report[10],0x26);
        assert_eq!(r.engine.as_ref().unwrap().profile.feedback.right_trigger.mode,Mode::Game);
        r.preview_triggers(rev,2,false,None).unwrap();
        assert!(r.output_paused());
        let almost_expired=Instant::now()+Duration::from_millis(200);
        r.trigger_preview.as_mut().unwrap().deadline=almost_expired;
        r.preview_triggers(rev,1,false,Some(draft.clone())).unwrap();
        assert!(r.trigger_preview.as_ref().unwrap().deadline>almost_expired);
        r.trigger_preview.as_mut().unwrap().deadline=Instant::now();
        assert!(r.preview_triggers(rev,1,false,Some(draft.clone())).is_err());
        r.update_feedback();
        assert!(!r.output_paused());
        assert_eq!(take(&r)[0].report[10],5);
        assert!(r.preview_triggers(rev,1,false,Some(draft.clone())).is_err());
        r.status.emitting=true;
        r.status.state="running".into();
        r.engine.as_mut().unwrap().profile.feedback.right_trigger.mode=Mode::Resistance;
        r.preview_triggers(rev,3,true,Some(draft)).unwrap();
        r.update_feedback();
        assert_eq!(take(&r)[0].report[10],0x26);
        r.preview_triggers(rev,3,false,None).unwrap();
        r.update_feedback();
        assert_eq!(take(&r)[0].report[10],0x21);
    }

    #[test]
    fn adaptive_feedback_mouse_only_uses_selected_dualsense_and_releases() {
        let (mut runtime, _, _rx) = fixture();
        runtime.sdl = Some(Capture::simulated(Instant::now()));
        runtime.status.device = Some(Device {
            id: 42, name: "Synthetic".into(), vendor: 0x054c, product: 0x09cc,
            path: "mock".into(), gameinput_container: None, apex_input: None, origin: InputOrigin::Physical,
            gyro: true, gamepad: true, accelerometer: true, touchpads: 0,
            rumble: false, lightbar: false, buttons: vec![], open_error: None,
        });
        runtime.engine.as_mut().unwrap().profile.feedback.left_trigger.mode =
            motion_core::adaptive::Mode::Resistance;
        runtime.status.emitting = true;
        let take = |r: &Runtime| r.sdl.as_ref().unwrap().take_effects();
        runtime.update_feedback();
        assert!(take(&runtime).is_empty()); // DualShock 4
        runtime.status.device.as_mut().unwrap().product = 0x0df2;
        runtime.status.device.as_mut().unwrap().origin = InputOrigin::Virtual;
        runtime.update_feedback();
        assert!(take(&runtime).is_empty());
        runtime.status.device.as_mut().unwrap().origin = InputOrigin::Physical;
        runtime.update_feedback();
        runtime.update_feedback();
        let effects = take(&runtime);
        assert_eq!(effects.len(), 1);
        assert_eq!(effects[0].report[0], 8);
        assert_eq!(effects[0].report[21], 0x21);
        runtime.status.ui_navigation = true;
        runtime.update_feedback();
        assert_eq!(take(&runtime)[0].report[21], 5);
        runtime.status.ui_navigation = false;
        runtime.update_feedback();
        assert_eq!(take(&runtime)[0].report[21], 0x21);
        runtime.clear_outputs().unwrap();
        let stop = take(&runtime);
        assert_eq!(stop[0].report[21], 5);
        assert!(!stop[0].active);
    }

    #[test]
    fn feedback_capture_waits_for_touch_release_and_requires_a_fresh_game_command() {
        struct FeedbackSink(Arc<Mutex<motion_core::feedback::FeedbackFrame>>);
        impl Sink for FeedbackSink {
            fn gamepad_status(&self) -> Option<GamepadStatus> {
                Some(mock_xbox_status())
            }
            fn feedback(&mut self) -> Option<motion_core::feedback::FeedbackFrame> {
                Some(self.0.lock().unwrap().clone())
            }
            fn button(&mut self, _: &str, _: bool) -> Result<()> {
                Ok(())
            }
            fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
                Ok(())
            }
            fn gamepad(&mut self, _: motion_core::engine::PadState) -> Result<()> {
                Ok(())
            }
        }
        let (mut runtime, _held, _rx) = fixture();
        let frame = Arc::new(Mutex::new(motion_core::feedback::FeedbackFrame {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: 1,
            rumble: [0.5, 0.25],
            lightbar: None,
        }));
        runtime.output = Some(Output::Local(Dispatcher::new(Box::new(FeedbackSink(frame.clone())))));
        let config = runtime.config.as_mut().unwrap();
        config.emit = true;
        config.profile.virtual_gamepad = GamepadTarget::Xbox360;
        runtime.engine = Some(Engine::new(config.profile.clone()).unwrap());
        runtime.status.emitting = true;
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.5, 0.25]);
        runtime.set_binding_capture(true).unwrap();
        assert_eq!(runtime.feedback.status.rumble, [0.; 2]);
        frame.lock().unwrap().sequence = 2;
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.; 2]);
        let contact = |active| InputEvent::Touch {
            pressure: 0.,
            time: SampleTime {
                host_ns: 10,
                sensor_ns: 0,
            },
            pad: 0,
            finger: 0,
            active,
            x: 0.5,
            y: 0.5,
        };
        runtime.input(contact(true), false).unwrap();
        runtime.set_binding_capture(false).unwrap();
        runtime.advance_capture(Instant::now()).unwrap();
        assert!(runtime.status.binding_capture);
        runtime.input(contact(false), false).unwrap();
        runtime.advance_capture(Instant::now()).unwrap();
        assert!(!runtime.status.binding_capture);
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.; 2]);
        frame.lock().unwrap().sequence = 3;
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.5, 0.25]);
    }
    fn down() -> InputEvent {
        InputEvent::Button {
            time: SampleTime {
                host_ns: 1,
                sensor_ns: 1,
            },
            index: 0,
            down: true,
        }
    }
    #[test]
    fn held_xbox_b_survives_high_rate_axes_and_a_long_poll_gap() {
        use motion_core::output::PadButtonSource::{Physical, Reset, Submitted};

        let (mut runtime, _, _rx) = fixture();
        let profile = &mut runtime.config.as_mut().unwrap().profile;
        profile.actions.clear();
        profile.gyro.enabled = false;
        profile.virtual_gamepad = GamepadTarget::Xbox360;
        profile.materialize_gamepad_bindings();
        runtime.engine = Some(Engine::new(profile.clone()).unwrap());
        let mut output =
            Dispatcher::new(Box::new(ObserveSink) as Box<dyn Sink>).with_scheduled_output();
        output.enable_pad_button_trace();
        runtime.output = Some(Output::Local(output));
        runtime.status.emitting = true;

        let time = |host_ns| SampleTime {
            host_ns,
            sensor_ns: 0,
        };
        let east = |ns, down| InputEvent::Button {
            time: time(ns),
            index: 1,
            down,
        };
        runtime.input(east(1_000_000, true), false).unwrap();
        for i in 1..=128 {
            let ns = 1_000_000 + i * 125_000 + if i >= 64 { 36_000_000 } else { 0 };
            runtime
                .input(
                    InputEvent::Axis {
                        time: time(ns),
                        index: 2,
                        value: (i * 120) as i16,
                    },
                    false,
                )
                .unwrap();
            if i % 2 == 0 {
                let engine = runtime.engine.as_mut().unwrap();
                engine.advance_input(ns);
                engine.advance_output(if i == 64 { 0.03625 } else { 0.00025 }, ns);
                runtime.dispatch_current(false).unwrap();
                runtime.output.as_mut().unwrap().flush_output().unwrap();
            }
        }
        // Both changes must survive even when they share a single output slot.
        runtime.input(east(54_000_000, false), false).unwrap();
        runtime.input(east(54_125_000, true), false).unwrap();
        runtime.clear_outputs().unwrap();
        let edges = runtime.status_snapshot().stats.pad_button_edges;
        assert!(edges.iter().all(|edge| edge.pin == "btn_east"));
        assert_eq!(
            edges.iter().map(|e| (e.source, e.down)).collect::<Vec<_>>(),
            [
                (Physical, true),
                (Submitted, true),
                (Physical, false),
                (Submitted, false),
                (Physical, true),
                (Submitted, true),
                (Reset, false),
            ]
        );
    }

    #[test]
    fn fast_chords_are_retained_after_release_and_snapshot_buttons_are_not_new_presses() {
        let (mut runtime, _held, _rx) = fixture();
        let b = |index, down| InputEvent::Button {
            time: SampleTime {
                host_ns: 1,
                sensor_ns: 1,
            },
            index,
            down,
        };
        runtime.input(b(9, true), false).unwrap();
        runtime.input(b(0, true), false).unwrap();
        runtime.input(b(0, false), false).unwrap();
        runtime.input(b(9, false), false).unwrap();
        assert_eq!(runtime.status.input_serial, 2);
        assert_eq!(runtime.status.input_chord, vec!["south", "left_shoulder"]);
        runtime.input(b(1, true), true).unwrap();
        assert_eq!(runtime.status.input_serial, 2);
        assert_eq!(runtime.status.press_parity, 1 | (1 << 9));
        runtime.input(b(0, true), false).unwrap();
        runtime.input(b(0, true), false).unwrap();
        assert_eq!(runtime.status.press_parity, 1 << 9);
        let lt = |value| InputEvent::Axis {
            index: 4, value, time: SampleTime { host_ns: 2, sensor_ns: 2 },
        };
        for value in [100, 22000, 32767, 0] {
            runtime.input(lt(value), false).unwrap();
        }
        assert_eq!(runtime.status.press_parity, (1 << 9) | (1 << motion_core::profile::BUTTONS.len()));
    }
    #[test]
    fn hot_reload_releases_old_keys_and_rejects_invalid_candidate_atomically() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        assert!(held.borrow().contains("key:SPACE"));
        let mut invalid = runtime.config.as_ref().unwrap().profile.clone();
        invalid.gyro.sensitivity = f32::NAN;
        assert!(runtime
            .apply("invalid".into(), invalid, "invalid.toml".into())
            .is_err());
        assert!(held.borrow().contains("key:SPACE"));
        assert_eq!(runtime.config.as_ref().unwrap().profile_id, "combat");
        let cursor = parse_profile(include_str!("../../../examples/cursor.toml")).unwrap();
        runtime
            .apply("cursor".into(), cursor, "cursor.toml".into())
            .unwrap();
        assert!(held.borrow().is_empty());
        assert_eq!(runtime.status.profile_id.as_deref(), Some("cursor"));
        assert_eq!(runtime.status.revision, 1);
    }
    #[test]
    fn disconnect_can_end_an_emitting_session_without_reconnect() {
        let (mut runtime, held, _rx) = fixture();
        runtime.stop_on_disconnect = true;
        runtime.config.as_mut().unwrap().emit = true;
        runtime.input(down(), false).unwrap();
        runtime.lost_device().unwrap();
        assert!(held.borrow().is_empty());
        assert_eq!(runtime.status.state, "idle");
        assert!(runtime.config.is_none());
        assert!(!runtime.status.emitting);
    }
    #[test]
    fn disconnect_releases_outputs_and_keeps_exact_interface_for_reconnect() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        runtime.lost_device().unwrap();
        assert!(held.borrow().is_empty());
        assert_eq!(runtime.status.state, "waiting");
        assert_eq!(
            runtime.config.as_ref().unwrap().device_path,
            "physical#MI_02"
        );
        assert!(runtime.engine.is_none());
        assert!(!runtime.status.emitting);
    }
    #[test]
    fn bad_file_hot_reload_keeps_current_config_and_short_presses_can_be_learned() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        runtime
            .input(
                InputEvent::Button {
                    time: SampleTime {
                        host_ns: 2,
                        sensor_ns: 2,
                    },
                    index: 0,
                    down: false,
                },
                false,
            )
            .unwrap();
        assert!(!runtime.status.buttons[0]);
        assert_eq!(runtime.status.last_input.as_deref(), Some("south"));
        assert_eq!(runtime.status.input_serial, 1);
        runtime
            .control(Control::Reload {
                path: "combat.toml".into(),
                result: Box::new(Err("bad TOML".into())),
            })
            .unwrap();
        assert!(runtime
            .status
            .reload_error
            .as_ref()
            .unwrap()
            .contains("bad TOML"));
        assert_eq!(runtime.config.as_ref().unwrap().profile_id, "combat");
        assert!(held.borrow().is_empty());
    }
    #[test]
    fn parent_eof_and_output_fault_clear_runtime() {
        let (mut runtime, held, _rx) = fixture();
        runtime.input(down(), false).unwrap();
        assert!(!runtime.control(Control::Closed).unwrap());
        assert!(held.borrow().is_empty());
        assert!(runtime.config.is_none());
        runtime.fault("simulated output failure".into());
        assert_eq!(runtime.status.state, "faulted");
        assert!(!runtime.status.emitting);
    }

    #[test]
    fn switching_pad_type_neutralizes_and_drops_the_old_target() {
        struct RecordingPad(Rc<RefCell<Vec<Option<PadState>>>>);
        impl Sink for RecordingPad {
            fn button(&mut self, _: &str, _: bool) -> Result<()> {
                Ok(())
            }
            fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
                Ok(())
            }
            fn gamepad(&mut self, pad: PadState) -> Result<()> {
                self.0.borrow_mut().push(Some(pad));
                Ok(())
            }
        }
        impl Drop for RecordingPad {
            fn drop(&mut self) {
                self.0.borrow_mut().push(None);
            }
        }
        let (mut runtime, _, _rx) = fixture();
        let config = runtime.config.as_mut().unwrap();
        config.profile.virtual_gamepad = GamepadTarget::Xbox360;
        runtime.engine = Some(Engine::new(config.profile.clone()).unwrap());
        let mut next = config.profile.clone();
        next.virtual_gamepad = GamepadTarget::DualShock4;
        let reports = Rc::new(RefCell::new(Vec::new()));
        runtime.output = Some(Output::Local(Dispatcher::new(Box::new(RecordingPad(reports.clone())))));
        runtime.input(down(), false).unwrap();
        runtime
            .apply("ds4".into(), next, "ds4.toml".into())
            .unwrap();
        let reports = reports.borrow();
        assert_ne!(reports[0], Some(PadState::default()));
        assert_eq!(reports[1..], [Some(PadState::default()), None]);
        assert_eq!(
            runtime.engine.as_ref().unwrap().profile.virtual_gamepad,
            GamepadTarget::DualShock4
        );
    }

    #[test]
    fn keyboard_mouse_profile_keeps_neutral_pad_connected_until_reused() {
        struct RecordingPad {
            reports: Rc<RefCell<Vec<Option<PadState>>>>,
            feedback_sequence: u64,
        }
        impl Sink for RecordingPad {
            fn gamepad_status(&self) -> Option<GamepadStatus> {
                Some(mock_xbox_status())
            }
            fn feedback(&mut self) -> Option<motion_core::feedback::FeedbackFrame> {
                self.feedback_sequence += 1;
                Some(motion_core::feedback::FeedbackFrame {
                    speaker_test: None,
                    grip_updates: Vec::new(),
                    trigger_updates: [None; 2],
                    sequence: self.feedback_sequence,
                    rumble: [0.5, 0.25],
                    lightbar: None,
                })
            }
            fn button(&mut self, _: &str, _: bool) -> Result<()> {
                Ok(())
            }
            fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
                Ok(())
            }
            fn gamepad(&mut self, pad: PadState) -> Result<()> {
                self.reports.borrow_mut().push(Some(pad));
                Ok(())
            }
        }
        impl Drop for RecordingPad {
            fn drop(&mut self) {
                self.reports.borrow_mut().push(None);
            }
        }

        let (mut runtime, _, rx) = fixture();
        let config = runtime.config.as_mut().unwrap();
        let keyboard_mouse = config.profile.clone();
        config.emit = true;
        config.profile.virtual_gamepad = GamepadTarget::Xbox360;
        let gamepad = config.profile.clone();
        runtime.engine = Some(Engine::new(gamepad.clone()).unwrap());
        let reports = Rc::new(RefCell::new(Vec::new()));
        runtime.output = Some(Output::Local(Dispatcher::new(Box::new(RecordingPad {
            reports: reports.clone(),
            feedback_sequence: 0,
        }))));
        runtime.status.emitting = true;
        runtime.input(down(), false).unwrap();
        runtime.update_feedback();
        assert_eq!(runtime.feedback.status.rumble, [0.5, 0.25]);
        assert_ne!(reports.borrow()[0], Some(PadState::default()));

        runtime
            .apply("mouse".into(), keyboard_mouse, "mouse.toml".into())
            .unwrap();
        runtime.input(down(), false).unwrap();
        runtime.update_feedback();
        assert!(!runtime.feedback.status.active);
        assert_eq!(runtime.feedback.status.rumble, [0.; 2]);
        assert_eq!(reports.borrow()[1], Some(PadState::default()));
        assert!(reports.borrow()[1..]
            .iter()
            .all(|report| *report == Some(PadState::default())));
        runtime.publish_status();
        assert!(matches!(
            rx.try_iter().last(),
            Some(Event::Status { status }) if status.output_gamepad.is_none()
        ));

        runtime
            .apply("pad".into(), gamepad, "pad.toml".into())
            .unwrap();
        runtime.input(down(), false).unwrap();
        assert!(matches!(
            reports.borrow().last(),
            Some(Some(pad)) if *pad != PadState::default()
        ));
        assert!(reports.borrow().iter().all(Option::is_some));

        // The same sink must survive both a deliberate pause and source loss.
        runtime.pause_mapping().unwrap();
        assert!(runtime.parked && runtime.status.mapping_paused);
        assert!(!runtime.status.emitting);
        assert_eq!(runtime.status.reconnects, 0);
        assert_eq!(reports.borrow().last(), Some(&Some(PadState::default())));
        runtime.control(Control::Request(Request { id: 50, command: Command::ResumeMapping })).unwrap();
        assert!(!runtime.status.mapping_paused);
        runtime.prepare_engine().unwrap();
        assert!(runtime.status.emitting && !runtime.parked);
        runtime.input(down(), false).unwrap();
        runtime.lost_device().unwrap();
        assert!(runtime.parked && !runtime.status.mapping_paused);
        assert_eq!(runtime.status.reconnects, 1);
        assert!(runtime.status_snapshot().output_gamepad.unwrap().connected);
        assert_eq!(reports.borrow().last(), Some(&Some(PadState::default())));
        runtime.prepare_engine().unwrap();
        assert!(reports.borrow().iter().all(Option::is_some));
        runtime.stop("F12").unwrap();
        assert!(reports
            .borrow()
            .ends_with(&[Some(PadState::default()), None]));
    }

    #[test]
    fn reconnect_requires_a_stable_path_instead_of_reusing_an_xinput_slot() {
        let (mut runtime, held, _rx) = fixture();
        runtime.config.as_mut().unwrap().device_path = "XInput#0".into();
        runtime.input(down(), false).unwrap();
        assert!(!held.borrow().is_empty());
        runtime.lost_device().unwrap();
        assert_eq!(runtime.status.state, "idle");
        assert!(runtime.config.is_none());
        assert!(held.borrow().is_empty());
    }
}
