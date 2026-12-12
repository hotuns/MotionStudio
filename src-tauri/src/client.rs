use crate::runtime;
use motion_core::{
    motion::GameAngleMeasurement,
    protocol::{Command as EngineCommand, Event, Request, Status, PROTOCOL_VERSION},
    sdl::Device,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

type EngineReply = Result<Option<GameAngleMeasurement>, String>;

// Windows can hold the first SDL device enumeration for several seconds
// during driver removal. The worker sends Hello before it starts that scan.
const INITIAL_SCAN_TIMEOUT: Duration = Duration::from_secs(30);
const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Clone, Default, Serialize)]
pub struct Snapshot {
    pub status: Status,
    // Keep report history out of WebView polling and overlay events.
    #[serde(skip)]
    pub diagnostic_reports: Option<Arc<motion_core::output::HidGamepadStats>>,
    // Only populated by diagnostic_snapshot, never in the live WebView feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_engine: Option<Arc<serde_json::Value>>,
    #[serde(skip)]
    pub status_seen: Option<Instant>,
    pub devices: Vec<Device>,
    pub restart_count: u32,
    pub engine_ready: bool,
    pub policy_error: Option<String>,
    pub logs: Vec<String>,
}
pub struct Client {
    app: AppHandle,
    lifecycle: Mutex<()>,
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<EngineReply>>>,
    serial: AtomicU64,
    generation: AtomicU64,
    pub stopping: AtomicBool,
    pub snapshot: Mutex<Snapshot>,
    pub stick_trace: Mutex<crate::stick_precision::Cache>,
    previous_engine: Mutex<Option<Arc<serde_json::Value>>>,
    last_seen: Mutex<Instant>,
}
impl Client {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            lifecycle: Mutex::new(()),
            child: Mutex::new(None),
            stdin: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            serial: AtomicU64::new(1),
            generation: AtomicU64::new(0),
            stopping: AtomicBool::new(false),
            snapshot: Mutex::new(Snapshot::default()),
            stick_trace: Mutex::default(),
            previous_engine: Mutex::default(),
            last_seen: Mutex::new(Instant::now()),
        })
    }
    pub fn diagnostic_snapshot(&self) -> Snapshot {
        let mut current = self.snapshot.lock().unwrap().clone();
        current.status.stats.output.hid_gamepad =
            current.diagnostic_reports.clone();
        current.previous_engine = self.previous_engine.lock().unwrap().clone();
        current
    }

    pub fn log(&self, text: String) {
        if let Ok(mut state) = self.snapshot.lock() {
            state.logs.push(text);
            if state.logs.len() > 60 {
                state.logs.remove(0);
            }
        }
    }
    pub fn spawn(self: &Arc<Self>) -> Result<(), String> {
        let _lifecycle = self
            .lifecycle
            .lock()
            .map_err(|_| "Engine lifecycle lock failed")?;
        self.spawn_worker()
    }
    fn spawn_worker(self: &Arc<Self>) -> Result<(), String> {
        if self.stopping.load(Ordering::Relaxed) {
            return Err("应用正在退出".into());
        }
        let path = runtime::engine_path(&self.app)?;
        let dll = runtime::resources(&self.app)?.join("SDL3.dll");
        if !path.is_file() || !dll.is_file() {
            return Err("引擎或 SDL3.dll 缺失，请重新构建或安装".into());
        }
        let _verified_engine = crate::installers::verify_engine(&path)?;
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let mut command = Command::new(&path);
        command
            .arg("--sdl")
            .arg(dll)
            .env("MOTION_STUDIO_DATA_DIR", runtime::runtime_dir(&self.app)?)
            .current_dir(path.parent().unwrap())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let mut child = command.spawn().map_err(|e| format!("引擎启动失败：{e}"))?;
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        *self.stdin.lock().map_err(|_| "Engine input lock failed")? = child.stdin.take();
        *self
            .child
            .lock()
            .map_err(|_| "Engine process lock failed")? = Some(child);
        *self.last_seen.lock().unwrap() = Instant::now();
        let this = self.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match motion_core::protocol::read_packet::<Event>(&mut reader) {
                    Ok(Some(event)) if this.generation.load(Ordering::SeqCst) == generation => {
                        this.receive(event)
                    }
                    Ok(None) => break,
                    Ok(_) => break,
                    Err(error) => {
                        this.log(format!("引擎通信中断：{error:#}"));
                        break;
                    }
                }
            }
        });
        let this = self.clone();
        std::thread::spawn(move || {
            use std::io::BufRead;
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if this.generation.load(Ordering::SeqCst) != generation {
                    break;
                }
                this.log(line.chars().take(2000).collect());
            }
        });
        Ok(())
    }
    fn receive(&self, event: Event) {
        *self.last_seen.lock().unwrap() = Instant::now();
        match event {
            Event::LayerNotice { name } => {
                let app = self.app.clone();
                let _ = self.app.run_on_main_thread(move || {
                    if let Some(state) = app.try_state::<crate::AppState>() {
                        if let Ok(settings) = state.settings.lock() {
                            let base = if settings.language == motion_core::storage::Language::En { "Base layer" } else { "基础层" };
                            let _ = state.overlay.show(&settings, name.as_deref().unwrap_or(base));
                        }
                    }
                });
            }
            Event::StickTrace { trace } => {
                if let Ok(mut cache) = self.stick_trace.lock() {
                    cache.ingest(*trace);
                }
            }
            Event::Hello { protocol, .. } => {
                if protocol != PROTOCOL_VERSION {
                    let message = if cfg!(debug_assertions) {
                        "桌面端与引擎版本不匹配，请停止开发服务后重新运行 npm run tauri dev。"
                    } else {
                        "桌面端与引擎版本不匹配，请重新安装同一版本的 Motion Studio。"
                    };
                    self.log(format!("{message} ({protocol} / {PROTOCOL_VERSION})"));
                    self.kill();
                    self.snapshot.lock().unwrap().status.reload_error = Some(message.into());
                } else {
                    self.snapshot.lock().unwrap().engine_ready = true;
                }
            }
            Event::Reply {
                id,
                ok,
                error,
                measurement,
            } => {
                if let Some(sender) = self.pending.lock().unwrap().remove(&id) {
                    let _ = sender.send(if ok {
                        Ok(measurement)
                    } else {
                        Err(error.unwrap_or_else(|| "引擎操作失败".into()))
                    });
                }
            }
            Event::Status { mut status } => {
                let new_fault = {
                    let mut snapshot = self.snapshot.lock().unwrap();
                    #[cfg(debug_assertions)]
                    if snapshot.status_seen.is_none() {
                        eprintln!("[motion-engine] first status received, state={}", status.state);
                    }
                    let new_fault = status.state == "faulted" && snapshot.status.state != "faulted";
                    if let Some(reports) = status.stats.output.hid_gamepad.take() {
                        snapshot.diagnostic_reports = Some(reports);
                    } else if snapshot.status.revision != status.revision || status.stats.io_rates.is_none() {
                        snapshot.diagnostic_reports = None;
                    }
                    if status.stats.recovery.is_none() {
                        status.stats.recovery = snapshot.status.stats.recovery.clone();
                    }
                    snapshot.status = *status.clone();
                    snapshot.status_seen = Some(Instant::now());
                    new_fault
                };
                if new_fault {
                    self.log(status.message.clone());
                    // Keep window calls off the engine reader. Only surface a
                    // short notice outside Studio, never device paths or logs.
                    let app = self.app.clone();
                    let _ = self.app.run_on_main_thread(move || {
                        let Some(state) = app.try_state::<crate::AppState>() else {
                            return;
                        };
                        if app.get_webview_window("main")
                            .is_some_and(|w| w.is_focused().unwrap_or(true))
                            || !state.client.snapshot.lock().is_ok_and(|s| s.status.state == "faulted")
                        {
                            return;
                        }
                        let Ok(settings) = state.settings.lock() else {
                            return;
                        };
                        let result = state.overlay.show_fault(&settings);
                        drop(settings);
                        if let Err(error) = result {
                            state.client.log(error);
                        }
                    });
                }
                self.publish_calibration();
                let _ = self.app.emit("engine-status", status);
            }
            Event::CalibrationButton { session_id, button } => {
                if let Some(state) = self.app.try_state::<crate::AppState>() {
                    state.game_calibration.pad_input(session_id, button);
                }
            }
            Event::Devices { devices } => {
                self.snapshot.lock().unwrap().devices = devices.clone();
                let _ = self.app.emit("engine-devices", devices);
            }
            Event::Calibration {
                device_path,
                bias,
                sensor,
            } => {
                let _ = self.app.emit(
                    "device-calibration",
                    serde_json::json!({"device_path": device_path, "bias": bias, "sensor":sensor}),
                );
                // Persist on the Rust side even if the webview is hidden or unavailable.
                if let Some(state) = self.app.try_state::<crate::AppState>() {
                    if let Ok(mut settings) = state.settings.lock() {
                        settings.calibrations.insert(device_path.clone(), bias);
                        settings.motion_calibrations.insert(device_path, sensor);
                        if let Err(error) = state.store.save_settings(&settings) {
                            self.log(format!("校准保存失败：{error:#}"));
                        }
                    }
                }
            }
            Event::Log { message } => self.log(message),
        }
    }
    fn publish_calibration(&self) {
        if let Some(state) = self.app.try_state::<crate::AppState>() {
            state.game_calibration.refresh();
        }
    }
    pub fn request(&self, command: EngineCommand) -> Result<(), String> {
        self.request_reply(command).map(|_| ())
    }
    pub fn finish_angle_measurement(
        &self,
        revision: u64,
    ) -> Result<Option<GameAngleMeasurement>, String> {
        self.request_reply(EngineCommand::EndMeasure {
            expected_revision: Some(revision),
        })
    }
    fn request_reply(
        &self,
        command: EngineCommand,
    ) -> Result<Option<GameAngleMeasurement>, String> {
        let timeout = match &command {
            EngineCommand::Start { .. }
            | EngineCommand::Apply { .. }
            | EngineCommand::ApplyCursor { .. } => 120,
            EngineCommand::RecoverVisibility => 30,
            EngineCommand::PrepareMaintenance if self.snapshot.lock().unwrap().status_seen.is_none() => {
                INITIAL_SCAN_TIMEOUT.as_secs() + 2
            }
            _ => 8,
        };
        let id = self.serial.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|_| "Request lock failed")?
            .insert(id, tx);
        let result = (|| {
            let mut input = self.stdin.lock().map_err(|_| "Engine input lock failed")?;
            let input = input.as_mut().ok_or("引擎未启动，请点击恢复引擎")?;
            serde_json::to_writer(&mut *input, &Request { id, command })
                .map_err(|e| e.to_string())?;
            input.write_all(b"\n").map_err(|e| e.to_string())?;
            input.flush().map_err(|e| e.to_string())?;
            Ok::<_, String>(())
        })();
        if let Err(error) = result {
            self.pending.lock().unwrap().remove(&id);
            return Err(error);
        }
        let result = rx
            .recv_timeout(Duration::from_secs(timeout))
            .map_err(|_| "引擎未及时响应；输出保护会在失去心跳后释放按键".to_string());
        self.pending.lock().unwrap().remove(&id);
        result?
    }
    fn kill(&self) {
        self.stdin.lock().unwrap().take();
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.pending.lock().unwrap().clear();
        self.snapshot.lock().unwrap().engine_ready = false;
        self.publish_calibration();
    }
    pub fn restart(self: &Arc<Self>) -> Result<(), String> {
        let _lifecycle = self
            .lifecycle
            .lock()
            .map_err(|_| "Engine lifecycle lock failed")?;
        self.restart_worker()
    }
    fn restart_worker(self: &Arc<Self>) -> Result<(), String> {
        if self.stopping.load(Ordering::Relaxed) {
            return Err("应用正在退出".into());
        }
        self.kill();
        // The HID helper owns a separate output lease, so a new worker cannot emit
        // until the previous worker's releases have completed.
        {
            let mut state = self.snapshot.lock().unwrap();
            // Keep one last bounded diagnostic record across a whole engine
            // process restart. Never restore its output state or held buttons.
            if state.status.stats.recovery.is_some() || state.status.stats.output.hid_ack.is_some() {
                *self.previous_engine.lock().unwrap() = Some(Arc::new(serde_json::json!({
                    "state": state.status.state,
                    "message": state.status.message,
                    "capture": state.status.stats.capture,
                    "recovery": state.status.stats.recovery,
                    "hid_ack": state.status.stats.output.hid_ack,
                })));
            }
            state.restart_count += 1;
            state.status = Status::default();
            state.diagnostic_reports = None;
            state.status_seen = None;
            state.status.message = "引擎已恢复，请手动开始映射".into();
        }
        self.spawn_worker()
    }
    pub fn monitor(self: &Arc<Self>) {
        let this = self.clone();
        std::thread::spawn(move || {
            let mut restarts = Vec::<Instant>::new();
            while !this.stopping.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(250));
                let Ok(_lifecycle) = this.lifecycle.try_lock() else {
                    continue;
                };
                if this.stopping.load(Ordering::Relaxed) {
                    break;
                }
                let exit = this
                    .child
                    .lock()
                    .unwrap()
                    .as_mut()
                    .and_then(|child| child.try_wait().ok().flatten());
                let last_seen = this.last_seen.lock().unwrap().elapsed();
                let (preparing, scanning) = {
                    let mut snapshot = this.snapshot.lock().unwrap();
                    let scanning = snapshot.engine_ready && snapshot.status_seen.is_none();
                    if scanning && last_seen > HEARTBEAT_TIMEOUT {
                        snapshot.status.message = "正在等待 Windows 完成首次手柄检测…".into();
                    }
                    (snapshot.status.state == "preparing_output", scanning)
                };
                let timeout = if preparing {
                    Duration::from_secs(120)
                } else if scanning {
                    INITIAL_SCAN_TIMEOUT
                } else {
                    HEARTBEAT_TIMEOUT
                };
                let stale = this.child.lock().unwrap().is_some() && last_seen > timeout;
                if exit.is_some() || stale {
                    #[cfg(debug_assertions)]
                    eprintln!("[motion-engine] exit={exit:?} last_event={last_seen:?} scanning={scanning} preparing={preparing}");
                    if stale && scanning && !preparing {
                        this.kill();
                        let mut snapshot = this.snapshot.lock().unwrap();
                        snapshot.status.state = "faulted".into();
                        snapshot.status.message = "首次手柄检测超时。请在组件管理中检查驱动状态，再到更新诊断重启引擎。".into();
                        continue;
                    }
                    this.log("引擎意外退出或无响应；清理输出后恢复待机，不自动恢复映射。".into());
                    restarts.retain(|t| t.elapsed() < Duration::from_secs(60));
                    if restarts.len() >= 3 {
                        this.kill();
                        let mut state = this.snapshot.lock().unwrap();
                        state.status.state = "faulted".into();
                        state.status.emitting = false;
                        state.status.message =
                            "引擎连续故障，自动重试已停止。可查看诊断后手动恢复。".into();
                    } else {
                        restarts.push(Instant::now());
                        if let Err(error) = this.restart_worker() {
                            this.log(error.clone());
                            this.snapshot.lock().unwrap().status.message = error;
                        }
                    }
                }
            }
        });
    }
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::Relaxed);
        let _lifecycle = self.lifecycle.lock().unwrap();
        self.stop_worker();
    }
    pub fn with_worker_stopped_for_update(
        self: &Arc<Self>,
        install: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let _lifecycle = self
            .lifecycle
            .lock()
            .map_err(|_| "Engine lifecycle lock failed")?;
        if self.stopping.load(Ordering::Relaxed) {
            return Err("应用正在退出".into());
        }
        self.stop_worker();
        // On Windows the updater exits this process if the installer starts.
        // A launch failure leaves this version open, with the worker back in standby.
        let result = install();
        if let Err(error) = self.spawn_worker() {
            self.log(error);
        }
        result
    }
    fn stop_worker(&self) {
        self.stdin.lock().unwrap().take(); // Worker observes EOF and releases normally.
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(3) {
            let ended = self
                .child
                .lock()
                .unwrap()
                .as_mut()
                .is_none_or(|c| c.try_wait().ok().flatten().is_some());
            if ended {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        self.kill();
    }
}
