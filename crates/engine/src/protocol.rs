use crate::{profile::Profile, sdl::Device};
use anyhow::{bail, Context, Result};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    io::{BufRead, Read},
    path::PathBuf,
};

// v53 adds typed Flydigi hardware feedback and preview.
// v55 adds per-interface input preferences and native APEX diagnostics.
// v56 carries the physical speaker level on the first native feedback frame.
// v57 adds an exclusive capture mode and single, timed raw stick samples.
// v58 prevents older engines from silently ignoring compensated travel in a scan.
pub const PROTOCOL_VERSION: u32 = 59;
pub const MAX_MESSAGE: usize = 512 * 1024;

pub fn default_speaker_volume() -> u8 { 25 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunConfig {
    #[serde(default = "default_speaker_volume")]
    pub dualsense_speaker_volume: u8,
    #[serde(default)]
    pub flydigi_input: crate::sdl::FlydigiInput,
    #[serde(default)]
    pub steam_controller: bool,
    pub profile_id: String,
    pub profile: Profile,
    pub profile_file: PathBuf,
    pub device_path: String,
    pub emit: bool,
    #[serde(default = "enabled")]
    pub auto_hide: bool,
    #[serde(default)]
    pub hide_target: Option<String>,
    #[serde(default)]
    pub hide_interfaces: Vec<String>,
    #[serde(default)]
    pub mouse_display_sync: bool,
    #[serde(default)]
    pub io_rates: crate::timing::IoRates,
    #[serde(default)]
    pub bias: [f32; 3],
    #[serde(default)]
    pub sensor_calibration: crate::motion_config::SensorCalibration,
}
fn enabled() -> bool {
    true
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Request {
    pub id: u64,
    #[serde(flatten)]
    pub command: Command,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    StartStickPrecision { session: u64, expected_revision: u64, right: bool },
    EndStickPrecision { session: u64 },
    RecordPractice { token:u64, reference:Box<Profile> },
    Train { token: u64, revision: u64, profile: Option<Box<Profile>> },
    WatchSignals,
    WatchOutput,
    Start {
        config: Box<RunConfig>,
    },
    FlydigiPreview { device_id:u32, expected_revision:u64, session:u64, begin:bool, preview:Option<crate::haptics::flydigi::Preview> },
    TriggerPreview {
        expected_revision: u64,
        session: u64,
        begin: bool,
        preview: Option<Box<crate::adaptive::Preview>>,
    },
    HapticProbe {
        expected_revision: u64,
        session: u64,
        preview: Option<crate::haptics::probe::Effect>,
    },
    Navigate {
        #[serde(default)]
        flydigi_input: crate::sdl::FlydigiInput,
        device_path: String,
    },
    Apply {
        profile_id: String,
        profile: Box<Profile>,
        profile_file: PathBuf,
    },
    ApplyCursor {
        profile_id: String,
        profile: Box<Profile>,
        profile_file: PathBuf,
    },
    Stop,
    PauseMapping,
    ResumeMapping,
    RecoverVisibility,
    RecoverDualSense,
    PrepareMaintenance,
    SetBindingCapture {
        active: bool,
    },
    SetCalibrationControls {
        session_id: CalibrationSessionId,
        expected_revision: u64,
        active: bool,
        #[serde(default)]
        curve: bool,
        #[serde(default)]
        scan: bool,
    },
    StartCurveProbe {
        session_id: CalibrationSessionId,
        expected_revision: u64,
        push: u64,
        percent: u8,
        travel: i16,
        laps: u8,
        align: bool,
    },
    StartLinearityTest {
        session_id: CalibrationSessionId,
        expected_revision: u64,
        push: u64,
        test: LinearityTest,
    },
    StartCurveSample {
        session_id: CalibrationSessionId,
        expected_revision: u64,
        push: u64,
        percent: u8,
        /// For verification, percent labels the target speed and travel is its inverse.
        #[serde(default)]
        travel: Option<f32>,
        reverse: bool,
        target_hwnd: u64,
        target_pid: u32,
        expires_ms: u64,
    },
    CancelCurveProbe { session_id: CalibrationSessionId },
    SetStopOnDisconnect { enabled: bool },
    BluetoothAudio { device_id: u32, session: u64, action: crate::haptics::bt_audio::Action },
    SetControllerAudio { device_id: u32, output: crate::dualsense_relay::AudioOutput, volume: u8 },
    SetControllerLights { lights: crate::controller_lights::Lights },
    SetUiBindings { bindings: crate::navigation::UiBindings },
    SetPadShortcuts {
        bindings: Vec<crate::shortcut::PadShortcut>,
    },
    Scan,
    Calibrate,
    CalibrateFace {
        axis: usize,
        positive: bool,
    },
    SetSensorCalibration {
        calibration: Box<crate::motion_config::SensorCalibration>,
    },
    BeginMeasure {
        axis: String,
        #[serde(default)]
        scale: Option<f32>,
        #[serde(default)]
        expected_revision: Option<u64>,
    },
    TrialTurn {
        scale: f32,
        #[serde(default)]
        output: Option<crate::profile::GyroOutput>,
        expected_revision: u64,
    },
    EndMeasure {
        #[serde(default)]
        expected_revision: Option<u64>,
    },
    ResetPose,
    ResetFilters,
    Shutdown,
}
/// One finite trace. Each sample is [microseconds, X, Y] in the native
/// signed axis range. Only the physical (SDL) stream has positive Y down.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StickTrace {
    pub session: u64,
    pub revision: u64,
    pub device: String,
    pub profile: String,
    pub io_rates: crate::timing::IoRates,
    pub display_sync: Option<DisplaySyncStatus>,
    pub xinput_slot: Option<u32>,
    pub right: bool,
    pub target: crate::profile::GamepadTarget,
    pub emitting: bool,
    pub elapsed_us: u32,
    pub duration_ms: u32,
    pub finished: bool,
    pub interrupted: bool,
    pub dropped: u32,
    pub readback_failed: bool,
    pub masks: Option<[u16; 2]>,
    pub reads: u32,
    pub matches: u32,
    /// Physical FIFO, mapped frame, successful sink submission, XUSB reply.
    pub points: [Vec<(u32, i16, i16)>; 4],
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct GyroQuality {
    #[serde(default)]
    pub interval_us: Option<f64>,
    #[serde(default)]
    pub jitter_us: Option<f64>,
    pub window: u64,
    pub elapsed_us: u64,
    pub received: u64,
    pub invalid: u64,
    pub repeated: u64,
    pub linear: u64,
    pub moving: u64,
    pub shared_host: u64,
    pub sensor_advanced: u64,
    pub integrated: u64,
    /// Integrated on the per-sample clock of a batched Switch Pro report.
    #[serde(default)]
    pub ns_batch_integrated: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SignalPreview {
    pub time_ms: u64,
    /// Before Studio calibration, with gravity included. Acceleration in g.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accel: Option<ImuWindow>,
    /// Before Studio bias correction. Angular velocity in degrees per second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub angular: Option<ImuWindow>,
    // XYZ in millidegrees/s, host and sensor intervals in µs (-1 unavailable), class.
    pub gyro: Vec<[i32; 6]>,
    // Time in ms, strong and weak intensity in permille.
    pub rumble: Vec<[u32; 3]>,
}

/// Unweighted statistics of the latest continuous raw FIFO samples. The norm
/// statistics describe the distribution of individual vector lengths.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ImuWindow {
    pub latest: [f32; 3],
    pub mean: [f32; 3],
    pub stddev: [f32; 3],
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub norm_mean: f32,
    pub norm_stddev: f32,
    pub count: u32,
    pub duration_ms: u32,
    pub age_ms: u32,
    pub serial: u64,
}

/// Work between the starts of two consecutive scheduled flushes.
/// An interval can include multiple input polls and FIFO continuations.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct OutputInterval {
    pub interval_us: u64,
    pub target_us: u64,
    pub previous_flush_us: u64,
    pub polls: u64,
    pub sdl_poll_us: u64,
    #[serde(default)]
    pub capture_handoff_us: u64,
    pub input_work_us: u64,
    pub input_events: u64,
    pub gyro_samples: u64,
    pub queue_max_us: u64,
    pub input_pending: bool,
    pub output_prepare_us: u64,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CaptureStats {
    pub xinput_slot: Option<u32>,
    pub xinput_packets: u64,
    pub xinput_axis_events: u64,
    pub xinput_fallbacks: u64,
    pub xinput_read_max_us: u64,
    pub stick_pairs: u64,
    pub mapping_hz: u32,
    pub mapping_ticks: u64,
    pub mapping_skipped_ticks: u64,
    pub output_wait_misses: u64,
    pub output_wait_skips: u64,
    pub output_wait_max_us: u64,
    pub output_handoff_max_us: u64,
    pub output_no_new_frame: u64,
    pub status_build_max_us: u64,
    pub writer_snapshot_max_us: u64,
    /// Chronological overlap only. It does not imply the UI caused a delay.
    pub long_intervals_with_status: u64,
    pub long_intervals_with_writer_snapshot: u64,
    pub queue_peak_events: usize,
    pub queue_peak_polls: usize,
    pub handoff_max_us: u64,
    pub stale_resyncs: u64,
    pub output_stalls: u64,
    pub output_stall_max_us: u64,
    pub poll_timeouts: u64,
    /// Components of the single slowest completed SDL poll.
    pub slowest_update_us: u64,
    pub slowest_flush_us: u64,
    pub slowest_watchdog_us: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RecoveryStats {
    pub overflows: u64,
    pub dropped_polls: u64,
    pub dropped_events: u64,
    pub output_interruptions: u64,
    pub worker_restarts: u64,
    pub baselines: u64,
    pub switches: u64,
    pub prepare_us: u64,
    pub prepare_max_us: u64,
    pub commit_us: u64,
    pub commit_max_us: u64,
    pub first_cause: Option<String>,
    pub events: std::collections::VecDeque<RecoveryEvent>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecoveryEvent {
    pub at_ms: u64,
    pub kind: String,
    pub detail: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct IntervalStats {
    pub count: u64,
    pub mean_us: f64,
    pub jitter_us: f64,
    pub min_us: f64,
    pub max_us: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct StageTiming {
    pub target_hz: u32,
    pub hz: f64,
    pub samples: u64,
    pub intervals: Option<IntervalStats>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PipelineWindow {
    pub duration_ms: u64,
    pub input: StageTiming,
    pub mapping: Option<StageTiming>,
    pub output: Option<StageTiming>,
    pub dropped_output_records: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PerformanceWindow {
    pub elapsed_ms: u64,
    pub poll_hz: f64,
    pub events_hz: f64,
    pub output_hz: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pipeline: Option<PipelineWindow>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Stats {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub performance_window: Option<PerformanceWindow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recovery: Option<std::sync::Arc<RecoveryStats>>,
    #[serde(default)]
    pub capture: CaptureStats,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub io_rates: Option<crate::timing::IoRates>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pad_button_edges: Vec<crate::output::PadButtonEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gyro_quality: Option<GyroQuality>,
    pub gyro_events: u64,
    pub gyro_hz: f64,
    pub stale_events: u64,
    pub invalid_timestamps: u64,
    pub gaps: u64,
    pub process_p99_us: u64,
    pub queue_p99_us: u64,
    #[serde(default)]
    pub queue_max_us: u64,
    #[serde(default)]
    pub gyro_host_gap_max_us: u64,
    #[serde(default)]
    pub input_full_batches: u64,
    #[serde(default)]
    pub input_budget_yields: u64,
    #[serde(default)]
    pub output_intervals: u64,
    #[serde(default)]
    pub output_long_intervals: u64,
    #[serde(default)]
    pub output_long_with_slow_poll: u64,
    #[serde(default)]
    pub output_long_with_slow_input: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worst_output_interval: Option<OutputInterval>,
    #[serde(default)]
    pub output_interval_max_us: u64,
    #[serde(default)]
    pub output_flush_max_us: u64,
    #[serde(default)]
    pub output_overrun_p99_us: u64,
    #[serde(default)]
    pub sdl_poll_max_us: u64,
    #[serde(default)]
    pub sdl_polls: u64,
    #[serde(default)]
    pub input_events: u64,
    #[serde(default)]
    pub sdl_poll_total_us: u64,
    #[serde(default)]
    pub feedback_tick_max_us: u64,
    pub mouse_counts: [i64; 2],
    #[serde(default)]
    pub output: crate::output::OutputStats,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DisplaySyncStatus {
    pub live: bool,
    pub frame_hz: u32,
    pub reports_per_frame: u32,
    #[serde(default)]
    pub vrr: bool,
    #[serde(default)]
    pub fallback_hz: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MappingStatus {
    pub name: String,
    pub input: String,
    pub output: String,
    pub trigger: crate::profile::Trigger,
    pub active: bool,
    pub latched: bool,
    pub reason: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TrainingView {
    pub token: u64,
    pub degrees: [f64; 2],
    pub presses: u64,
    pub confirmations: std::collections::VecDeque<[f64; 2]>,
    #[serde(default)]
    pub layers: Vec<String>,
    #[serde(default)]
    pub error: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Status {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flydigi: Option<crate::haptics::flydigi::Report>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bt_audio: Option<crate::haptics::bt_audio::Meter>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub training: Option<TrainingView>,
    pub state: String,
    pub message: String,
    pub profile_id: Option<String>,
    pub profile_name: Option<String>,
    pub device: Option<Device>,
    #[serde(default)]
    pub steam_controller: bool,
    pub emitting: bool,
    #[serde(default)]
    pub mapping_paused: bool,
    #[serde(default)]
    pub binding_capture: bool,
    #[serde(default)]
    pub active_layers: Vec<String>,
    #[serde(default)]
    pub mapping: Vec<MappingStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radial_menu: Option<crate::engine::radial::View>,
    #[serde(default)]
    pub visibility: crate::visibility::VisibilityStatus,
    #[serde(default)]
    pub output_backend: Option<crate::output::OutputBackend>,
    #[serde(default)]
    pub output_gamepad: Option<crate::output::GamepadStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mouse_display_sync: Option<DisplaySyncStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_preview: Option<crate::output::OutputPreview>,
    #[serde(default)]
    pub feedback: crate::feedback::FeedbackStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signal_preview: Option<SignalPreview>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub haptic_probe: Option<crate::haptics::probe::Report>,
    pub revision: u64,
    pub reconnects: u64,
    pub reload_error: Option<String>,
    pub buttons: Vec<bool>,
    pub axes: [f32; 6],
    #[serde(default)]
    pub processed_axes: [f32; 6],
    #[serde(default)]
    pub stick_regions: [crate::profile::StickRegion; 2],
    #[serde(default)]
    pub pad_region_capture: PadRegionCapture,
    #[serde(default)]
    pub pad_outer_capture: PadRegionCapture,
    #[serde(default)]
    pub pad_inner_capture: PadRegionCapture,
    #[serde(default)]
    pub touches: crate::touchpad::Contacts,
    pub gyro: [f32; 3],
    pub calibration_progress: f32,
    #[serde(default)]
    pub motion: crate::motion::MotionTelemetry,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curve_probe: Option<CurveProbeStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub power: Option<crate::sdl::PowerInfo>,
    #[serde(default)]
    pub light_error: bool,
    pub input_serial: u64,
    /// One bit per physical button, then LT/RT. Preserve tap parity between UI frames.
    #[serde(default)]
    pub press_parity: u64,
    #[serde(default)]
    pub mapping_shortcut_serial: u64,
    #[serde(default)]
    pub mapping_shortcut_start: bool,
    #[serde(default)]
    pub pad_shortcuts: Vec<crate::shortcut::PadShortcut>,
    #[serde(default)]
    pub pad_shortcut_events: Vec<PadShortcutEvent>,
    #[serde(default)]
    pub pad_shortcut_serial: u64,
    #[serde(default)]
    pub pad_shortcut_baseline: u64,
    pub last_input: Option<String>,
    #[serde(default)]
    pub input_chord: Vec<String>,
    #[serde(default)]
    pub ui_navigation: bool,
    #[serde(default)]
    pub navigation_serial: u64,
    #[serde(default)]
    pub navigation_events: Vec<crate::navigation::NavEvent>,
    #[serde(default)]
    pub navigation_held: Vec<crate::navigation::NavCommand>,
    pub stats: Stats,
}
impl Default for Status {
    fn default() -> Self {
        Self {
            state: "idle".into(),
            message: "引擎已就绪".into(),
            profile_id: None,
            profile_name: None,
            device: None,
            steam_controller: false,
            emitting: false,
            mapping_paused: false,
            binding_capture: false,
            active_layers: vec![],
            mapping: vec![],
            radial_menu: None,
            visibility: Default::default(),
            output_backend: None,
            output_gamepad: None,
            mouse_display_sync: None,
            flydigi: None,
            bt_audio: None,
            training: None,
            output_preview: None,
            feedback: Default::default(),
            signal_preview: None,
            haptic_probe: None,
            revision: 0,
            reconnects: 0,
            reload_error: None,
            buttons: vec![false; crate::profile::BUTTONS.len()],
            axes: [0.0; 6],
            processed_axes: [0.0; 6],
            stick_regions: Default::default(),
            pad_region_capture: Default::default(),
            pad_outer_capture: Default::default(),
            pad_inner_capture: Default::default(),
            touches: Default::default(),
            gyro: [0.0; 3],
            calibration_progress: 0.0,
            motion: Default::default(),
            curve_probe: None,
            power: None,
            light_error: false,
            input_serial: 0,
            press_parity: 0,
            mapping_shortcut_serial: 0,
            mapping_shortcut_start: false,
            pad_shortcuts: vec![],
            pad_shortcut_events: vec![],
            pad_shortcut_serial: 0,
            pad_shortcut_baseline: 0,
            last_input: None,
            input_chord: vec![],
            ui_navigation: false,
            navigation_serial: 0,
            navigation_events: vec![],
            navigation_held: vec![],
            stats: Stats::default(),
        }
    }
}

/// A press of the rule at `index` in the same status frame's `pad_shortcuts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PadShortcutEvent {
    pub serial: u64,
    pub index: usize,
}

/// Latest physical chord with stick directions replaced by native ring inputs.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PadRegionCapture {
    pub serial: u64,
    pub chord: Vec<String>,
}
pub type CalibrationSessionId = uuid::Uuid;

pub const CURVE_TARGETS: [u8; 6] = [10, 25, 50, 75, 90, 100];
pub const CURVE_SCAN_LEVELS: [u8; 11] = [5, 10, 15, 20, 30, 40, 50, 60, 75, 90, 100];
pub const CURVE_SAMPLE_MS: u64 = 1050;

pub fn curve_turn_seconds(full_dps: f32, percent: u8, laps: u8) -> f64 {
    360. * f64::from(laps) * 100. / (f64::from(full_dps) * f64::from(percent))
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LinearityTest {
    pub speeds: [u8; 2],
    pub repeats: u8,
    pub compensated: bool,
    pub reverse: bool,
}

impl LinearityTest {
    // Keep both legs proportional, even if the full-stick estimate is inaccurate.
    pub fn seconds(self, full_dps: f32) -> Option<[f64; 2]> {
        let [a, b] = self.speeds;
        if !(10..=100).contains(&a) || !(10..=100).contains(&b)
            || !matches!(self.repeats, 1 | 3 | 5) || !full_dps.is_finite() || full_dps <= 0.
        {
            return None;
        }
        let area = (9000. / f64::from(full_dps))
            .clamp(0.18 * f64::from(a.max(b)), 2.5 * f64::from(a.min(b)));
        Some([area / f64::from(a), area / f64::from(b)])
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct CurveProbeStatus {
    pub session_id: CalibrationSessionId,
    pub seeds: [i16; CURVE_TARGETS.len()],
    pub push: u64,
    pub centered: bool,
    pub phase: CurveProbePhase,
    #[serde(default)]
    pub round: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CurveProbePhase {
    Ready,
    Turning,
    Finished,
    Interrupted,
    Returning,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CalibrationButton {
    Measure,
    Apply,
    Less,
    More,
    Mode,
    Back,
    Prev,
    Next,
    Laps,
    Reset,
    Stick { push: u64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    LayerNotice { name: Option<String> },
    PracticeReplay { token:u64, result:serde_json::Value },
    StickTrace { trace: Box<StickTrace> },
    Hello {
        protocol: u32,
        version: String,
    },
    Reply {
        id: u64,
        ok: bool,
        error: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        measurement: Option<crate::motion::GameAngleMeasurement>,
    },
    Status {
        status: Box<Status>,
    },
    Devices {
        devices: Vec<Device>,
    },
    CalibrationButton {
        session_id: CalibrationSessionId,
        button: CalibrationButton,
    },
    Calibration {
        device_path: String,
        bias: [f32; 3],
        sensor: crate::motion_config::SensorCalibration,
    },
    Log {
        message: String,
    },
}
pub fn read_packet<T: DeserializeOwned>(reader: &mut impl BufRead) -> Result<Option<T>> {
    let mut bytes = Vec::new();
    let n = reader
        .take((MAX_MESSAGE + 1) as u64)
        .read_until(b'\n', &mut bytes)?;
    if n == 0 {
        return Ok(None);
    }
    if n > MAX_MESSAGE {
        bail!("IPC message exceeds size limit");
    }
    if bytes.last() != Some(&b'\n') {
        bail!("Incomplete IPC message");
    }
    Ok(Some(
        serde_json::from_slice(&bytes).context("Invalid IPC message")?,
    ))
}
