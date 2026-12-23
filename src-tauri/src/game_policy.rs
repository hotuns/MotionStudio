//! Foreground edges live in the existing policy thread, even with a hidden WebView.
//! Process handles and automatic selections are transient. No change to manual history.
use crate::{
    client::{DetectedGame, Snapshot},
    game_windows::{self, Process},
    AppState,
};
use motion_core::{
    game_detection::{BlurAction, ExitAction, GameDetection},
    protocol::Command,
    sdl::{Device, InputOrigin},
    storage::Settings,
};
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Emitter;

#[derive(Default)]
pub struct Ui {
    // None until the main window has loaded and whenever it owns an edit or dialog.
    device: Mutex<Option<String>>,
    stops: AtomicU64,
}
impl Ui {
    pub fn stop(&self) {
        self.stops.fetch_add(1, Ordering::Release);
    }
}

#[tauri::command]
pub fn game_switch_context(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    blocked: bool,
    device_path: String,
) {
    if window.label() == "main" {
        *state.game_ui.device.lock().unwrap() = (!blocked).then_some(device_path);
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Focus {
    Game {
        pid: u32,
        game: String,
        entry: String,
    },
    Desktop,
}

#[derive(Default)]
struct Stable(Option<(Focus, Instant)>);
impl Stable {
    fn ready(&mut self, focus: Option<&Focus>, now: Instant) -> bool {
        let Some(focus) = focus else {
            self.0 = None;
            return false;
        };
        if let Some((prior, since)) = &self.0 {
            if prior == focus {
                return now.saturating_duration_since(*since) >= Duration::from_millis(500);
            }
        }
        self.0 = Some((focus.clone(), now));
        false
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
enum Output {
    #[default]
    Unchanged,
    Start,
    Resume(String),
    Stop,
}
#[derive(Debug, Default, PartialEq, Eq)]
struct Plan {
    target: Option<String>,
    output: Output,
}

#[derive(Default)]
struct Session {
    original: Option<(String, bool)>,
    // Recent games are kept until their own process exits. Desktop is never a visit.
    profiles: Vec<(String, String)>,
    foreground: Option<String>,
    // With Keep, the user can still apply changes to this game while on the desktop.
    retained: Option<String>,
    paused: Option<String>,
    started: bool,
    stopped: bool,
}

impl Session {
    fn block_arrivals(&self) -> bool {
        self.original.is_some() && (self.stopped || self.paused.is_some())
    }

    fn stop(&mut self) {
        self.paused = None;
        self.stopped = true;
        self.started = false;
    }

    fn step(
        &mut self,
        focus: &Focus,
        prefs: &GameDetection,
        current: &str,
        emitting_path: Option<&str>,
        alive: impl Fn(&str) -> bool,
    ) -> Option<Plan> {
        let running = emitting_path.is_some();
        if running {
            self.paused = None;
        }
        self.profiles.retain(|(game, _)| alive(game));
        if let Some(active) = self.foreground.as_ref().or(self.retained.as_ref()) {
            if let Some((_, profile)) = self.profiles.iter_mut().find(|(id, _)| id == active) {
                if profile != current {
                    current.clone_into(profile);
                }
            }
        }
        match focus {
            Focus::Game { game, entry, .. } => {
                let existing = self.profiles.iter().find(|(id, _)| id == game);
                if self.foreground.as_ref() == Some(game) && existing.is_some() {
                    return None;
                }
                self.original
                    .get_or_insert_with(|| (current.to_owned(), running));
                let first = existing.is_none();
                let retained = !first && self.retained.as_ref() == Some(game);
                let target = existing.map_or_else(|| entry.clone(), |(_, profile)| profile.clone());
                if first {
                    self.profiles.push((game.clone(), target.clone()));
                }
                self.foreground = Some(game.clone());
                self.retained = None;
                // Alt+Tab with Keep never left this profile. Preserve the shortcut
                // return stack, including a pending toggle back to the previous profile.
                if retained {
                    return Some(Plan::default());
                }
                let output = if let Some(path) = self.paused.take() {
                    Output::Resume(path)
                } else if first && prefs.auto_start && !running && !self.stopped {
                    self.started = true;
                    Output::Start
                } else {
                    Output::Unchanged
                };
                Some(Plan {
                    target: Some(target),
                    output,
                })
            }
            Focus::Desktop if self.profiles.is_empty() => {
                if self.original.is_none() {
                    self.stopped = false;
                }
                let (before, was_running) = self.original.take()?;
                let plan = match prefs.on_exit {
                    ExitAction::Restore => Plan {
                        target: Some(before),
                        output: if self.started && !was_running && running {
                            Output::Stop
                        } else if was_running && !self.stopped {
                            self.paused.take().map_or(Output::Unchanged, Output::Resume)
                        } else {
                            Output::Unchanged
                        },
                    },
                    ExitAction::Desktop => Plan {
                        target: Some(prefs.desktop_profile.clone()),
                        output: Output::Unchanged,
                    },
                    ExitAction::Stop => Plan {
                        target: None,
                        output: Output::Stop,
                    },
                    ExitAction::Keep => Plan::default(),
                };
                *self = Self::default();
                Some(plan)
            }
            Focus::Desktop => {
                let game = self.foreground.take()?;
                self.retained = (prefs.on_blur == BlurAction::Keep).then_some(game);
                let mut plan = Plan::default();
                match prefs.on_blur {
                    BlurAction::Desktop => plan.target = Some(prefs.desktop_profile.clone()),
                    BlurAction::Pause if running => {
                        self.paused = emitting_path.map(str::to_owned);
                        plan.output = Output::Stop;
                    }
                    _ => {}
                }
                Some(plan)
            }
        }
    }
}

#[derive(Default)]
pub struct Monitor {
    last_sample: Option<Instant>,
    stable: Stable,
    // Most recently confirmed foreground process last, including repeat visits.
    processes: Vec<(String, Process)>,
    session: Session,
    was_mapping: bool,
    worker: Option<u32>,
    stops: u64,
    serial: u64,
    suspend_cursor: bool,
}

fn linked_process(prefs: &GameDetection, game: &str, path: &str, alive: bool) -> bool {
    alive
        && prefs
            .match_game(path)
            .is_some_and(|link| link.game_id == game)
}

fn detected_game(recent: Option<&str>, stable: Option<&Focus>) -> Option<DetectedGame> {
    recent.map(|id| DetectedGame {
        id: id.to_owned(),
        foreground: matches!(stable, Some(Focus::Game { game, .. }) if game == id),
    })
}

fn available(snapshot: &Snapshot) -> bool {
    let s = &snapshot.status;
    snapshot.engine_ready
        && matches!(s.state.as_str(), "idle" | "observing" | "running")
        && !s.ui_navigation
        && !s.binding_capture
        && s.motion.measuring.is_none()
        && s.curve_probe.is_none()
        && s.training.is_none()
        && s.bt_audio.is_none()
        && !s.haptic_probe.as_ref().is_some_and(|probe| probe.running)
}

fn current_profile<'a>(snapshot: &'a Snapshot, settings: &'a Settings) -> &'a str {
    if matches!(snapshot.status.state.as_str(), "observing" | "running") {
        if let Some(id) = snapshot.status.profile_id.as_deref() {
            return id;
        }
    }
    snapshot
        .game_selection
        .as_ref()
        .map_or(&settings.selected_profile, |(_, id)| id)
}

fn physical_pad<'a>(snapshot: &'a Snapshot, selected: &str) -> Option<&'a Device> {
    if !snapshot.devices_ready {
        return None;
    }
    let mut pads = snapshot.devices.iter().filter(|pad| {
        pad.origin == InputOrigin::Physical
            && pad.gamepad
            && !pad.path.is_empty()
            && pad.open_error.is_none()
            && !pad.name.to_ascii_lowercase().contains("hidmaestro")
            && (selected.is_empty() || selected == pad.path)
    });
    let pad = pads.next()?;
    (pads.next().is_none()
        && snapshot
            .status
            .device
            .as_ref()
            .is_none_or(|d| d.path == pad.path))
    .then_some(pad)
}

fn focus_for(process: &Process, settings: &Settings) -> Focus {
    let Some(link) = settings.game_detection.match_game(&process.path) else {
        return Focus::Desktop;
    };
    let Some(entry) = settings
        .games
        .iter()
        .find(|g| g.id == link.game_id)
        .and_then(|g| link.profile(g))
    else {
        return Focus::Desktop;
    };
    Focus::Game {
        pid: process.pid,
        game: link.game_id.clone(),
        entry: entry.to_owned(),
    }
}

impl Monitor {
    // UI edits and captures pause recognition. Check only handles already owned by
    // this monitor, without consuming any focus or exit edge needed by Session.
    fn blocked(&mut self, state: &AppState) {
        self.stable.0 = None;
        let settings = state.settings.lock().unwrap();
        let recent =
            self.processes.iter().rev().find(|(game, p)| {
                linked_process(&settings.game_detection, game, &p.path, p.alive())
            });
        state.client.snapshot.lock().unwrap().detected_game =
            detected_game(recent.map(|(game, _)| game.as_str()), None);
    }

    pub fn record_rule_selection(
        &mut self,
        state: &AppState,
        app: &tauri::AppHandle,
        target: &str,
    ) {
        if self.session.original.is_none() || state.game_ui.device.lock().unwrap().is_none() {
            return;
        }
        self.record_selection(state, target);
        let _ = app.emit_to("main", "studio-game-selection", ());
    }

    fn record_selection(&mut self, state: &AppState, target: &str) {
        self.serial += 1;
        state.client.snapshot.lock().unwrap().game_selection =
            Some((self.serial, target.to_owned()));
    }

    pub fn suspend_cursor(&self) -> bool {
        self.suspend_cursor
    }

    fn interrupt(&mut self, snapshot: &Snapshot, stop: bool) {
        let status = &snapshot.status;
        let restarted = self
            .worker
            .replace(snapshot.restart_count)
            .is_some_and(|worker| worker != snapshot.restart_count);
        let ended = self.was_mapping && matches!(status.state.as_str(), "idle" | "observing");
        if status.emitting {
            self.was_mapping = true;
        }
        if ended || stop || restarted || status.state == "faulted" || !snapshot.engine_ready {
            if self.session.original.is_some()
                || matches!(self.stable.0, Some((Focus::Game { .. }, _)))
            {
                self.session.stop();
            }
            self.was_mapping = false;
        }
    }

    // true rebases cursor/shortcut edges before the new scope is sampled.
    pub fn poll(
        &mut self,
        state: &AppState,
        app: &tauri::AppHandle,
        snapshot: &Snapshot,
        stop_down: bool,
    ) -> bool {
        let enabled = {
            let settings = state.settings.lock().unwrap();
            settings.game_detection.enabled && !settings.game_detection.links.is_empty()
        };
        let stops = state.game_ui.stops.load(Ordering::Acquire);
        if !enabled {
            if snapshot.game_start_blocked
                || snapshot.game_selection.is_some()
                || snapshot.detected_game.is_some()
            {
                let mut latest = state.client.snapshot.lock().unwrap();
                latest.game_start_blocked = false;
                latest.game_selection = None;
                latest.detected_game = None;
            }
            let rebase = self.suspend_cursor;
            if self.last_sample.is_some() {
                *self = Self {
                    serial: self.serial,
                    ..Self::default()
                };
            }
            self.stops = stops;
            return rebase;
        }
        self.interrupt(snapshot, stop_down || stops != self.stops);
        if self.session.block_arrivals() != snapshot.game_start_blocked {
            state.client.snapshot.lock().unwrap().game_start_blocked =
                self.session.block_arrivals();
        }
        self.stops = stops;
        let now = Instant::now();
        if self
            .last_sample
            .is_some_and(|last| now.duration_since(last) < Duration::from_millis(100))
        {
            return false;
        }
        self.last_sample = Some(now);
        let selected = state.game_ui.device.lock().unwrap().clone();
        let Some(selected) = selected else {
            self.blocked(state);
            return false;
        };
        if stop_down
            || !available(snapshot)
            || state.game_calibration.is_open()
            || state.curve_scan.active()
            || state
                .shortcut_capture_until
                .lock()
                .unwrap()
                .is_some_and(|until| now < until)
        {
            self.blocked(state);
            return false;
        }
        let Ok(_operation) = state.operations.try_lock() else {
            self.blocked(state);
            return false;
        };
        let process = game_windows::foreground();
        let settings = state.settings.lock().unwrap();
        let prefs = &settings.game_detection;
        if !prefs.enabled {
            state.client.snapshot.lock().unwrap().detected_game = None;
            return false;
        }
        self.processes
            .retain(|(game, p)| linked_process(prefs, game, &p.path, p.alive()));
        let focus = process
            .as_ref()
            .map(|p| focus_for(p, &settings))
            .or_else(|| {
                // Do not blur on missing or access-denied windows. A signaled process handle
                // still lets us restore even when no new foreground window is readable.
                (self.session.original.is_some() && self.processes.is_empty())
                    .then_some(Focus::Desktop)
            });
        self.suspend_cursor = match &focus {
            Some(Focus::Game { game, .. }) => self.session.foreground.as_ref() != Some(game),
            _ => {
                self.session.original.is_some()
                    && (self.session.foreground.is_some() || prefs.on_blur != BlurAction::Desktop)
            }
        };
        if !self.stable.ready(focus.as_ref(), now) {
            state.client.snapshot.lock().unwrap().detected_game =
                detected_game(self.processes.last().map(|(game, _)| game.as_str()), None);
            return false;
        }
        let Some(focus) = focus else {
            return false;
        };
        if let (Some(p), Focus::Game { game, .. }) = (process, &focus) {
            if let Some(i) = self
                .processes
                .iter()
                .position(|(_, active)| active.pid == p.pid)
            {
                self.processes[i..].rotate_left(1);
            } else {
                self.processes.push((game.clone(), p));
            }
        }
        let mut latest = state.client.snapshot.lock().unwrap();
        latest.detected_game = detected_game(
            self.processes.last().map(|(game, _)| game.as_str()),
            Some(&focus),
        );
        if !available(&latest)
            || latest.restart_count != snapshot.restart_count
            || latest.status.revision != snapshot.status.revision
            || latest.status.state != snapshot.status.state
            || latest.status.profile_id != snapshot.status.profile_id
        {
            return false;
        }
        let current = current_profile(&latest, &settings);
        let emitting_path = latest
            .status
            .device
            .as_ref()
            .filter(|_| latest.status.emitting)
            .map(|d| d.path.as_str());
        let Some(plan) = self
            .session
            .step(&focus, prefs, current, emitting_path, |game| {
                self.processes.iter().any(|(id, _)| id == game)
            })
        else {
            return false;
        };
        let current = current.to_owned();
        latest.game_start_blocked = self.session.block_arrivals();
        let runtime = settings.clone();
        drop(latest);
        drop(settings);
        self.suspend_cursor = self.session.original.is_some()
            && self.session.foreground.is_none()
            && runtime.game_detection.on_blur != BlurAction::Desktop;
        if plan == Plan::default() {
            let _ = app.emit_to("main", "studio-game-selection", ());
            return true;
        }
        let result = self.execute(
            state, snapshot, &runtime, &focus, &selected, &current, &plan,
        );
        if result.is_err() {
            if plan.output == Output::Start {
                self.session.started = false;
            }
            if plan.output == Output::Stop {
                self.session.paused = None;
            }
        }
        {
            let mut latest = state.client.snapshot.lock().unwrap();
            latest.game_start_blocked = self.session.block_arrivals();
            latest.policy_error = result.err().map(|error| format!("自动切换未执行：{error}"));
        }
        let _ = app.emit_to("main", "studio-game-selection", ());
        true
    }

    fn execute(
        &mut self,
        state: &AppState,
        snapshot: &Snapshot,
        settings: &Settings,
        focus: &Focus,
        selected: &str,
        current: &str,
        plan: &Plan,
    ) -> Result<(), String> {
        let status = &snapshot.status;
        if plan.output == Output::Stop && status.emitting {
            state.client.request(Command::Stop)?;
            self.was_mapping = false;
        }
        let Some(target) = plan.target.as_deref() else {
            return Ok(());
        };
        let entry = state.store.load(target).map_err(crate::text)?;
        if entry
            .profile
            .actions
            .iter()
            .chain(entry.profile.layers.iter().flat_map(|l| &l.actions))
            .any(|a| a.input.is_empty())
        {
            return Err("请先给待绑定的动作设置手柄输入。".into());
        }
        let mut error = None;
        let mut start_pad = None;
        if matches!(plan.output, Output::Start | Output::Resume(_)) && !status.emitting {
            let pad = physical_pad(snapshot, selected);
            let pad = pad.filter(|d| !matches!(&plan.output,Output::Resume(path) if path!=&d.path));
            if let Some(pad) = pad {
                let (auto_hide, hide_target) = settings.hiding_for(&pad.path);
                if entry.profile.layer_gyro_enabled() && !pad.gyro {
                    error = Some(
                        "当前接口没有体感，请在「设备输入」选择支持体感的接口，或关闭配置的体感。"
                            .to_string(),
                    );
                } else if auto_hide
                    && !motion_core::visibility::hide_target_ready(&pad.path, hide_target, settings.hiding_interfaces(&pad.path))
                {
                    error = Some("隐藏目标已断开或发生变化，请重新选择实体手柄。".to_string());
                } else {
                    start_pad = Some(pad);
                }
            } else {
                error = Some("请先选择一个手柄接口".to_string());
            }
        }
        // A stop, capture or focus change during a slow load invalidates both Start and Apply.
        if plan.output != Output::Stop {
            let foreground = game_windows::foreground();
            let changed = match focus {
                Focus::Game { .. } => foreground.is_none_or(|p| focus_for(&p, settings) != *focus),
                Focus::Desktop => foreground.is_some_and(|p| focus_for(&p, settings) != *focus),
            };
            if changed
                || state.game_ui.device.lock().unwrap().as_deref() != Some(selected)
                || state.game_ui.stops.load(Ordering::Acquire) != self.stops
                || state.game_calibration.is_open()
                || state.curve_scan.active()
                || state.client.stopping.load(Ordering::Acquire)
                || state
                    .shortcut_capture_until
                    .lock()
                    .unwrap()
                    .is_some_and(|until| Instant::now() < until)
            {
                return Err("当前输入状态已变化，请重新检测组件。".into());
            }
            let latest = state.client.snapshot.lock().unwrap();
            if !available(&latest)
                || latest.status.emitting != status.emitting
                || latest.restart_count != snapshot.restart_count
                || latest.status.revision != status.revision
                || latest.status.state != status.state
                || latest.status.profile_id != status.profile_id
                || start_pad.is_some_and(|pad| {
                    physical_pad(&latest, selected)
                        .is_none_or(|now| now.id != pad.id || now.path != pad.path)
                })
            {
                return Err("当前输入状态已变化，请重新检测组件。".into());
            }
            drop(latest);
            if let Some(pad) = start_pad {
                crate::start_entry(state, entry, settings, &pad.path, true)?;
            } else if matches!(status.state.as_str(), "running" | "observing") && current != target
            {
                crate::apply_entry(state, entry)?;
            }
        }
        state.history.lock().unwrap().clear();
        state.switch_input_revision.fetch_add(1, Ordering::Release);
        self.record_selection(state, target);
        if start_pad.is_none() && current != target {
            crate::notify_profile(state, target);
        }
        error.map_or(Ok(()), Err)
    }
}

#[cfg(test)]
mod tests;
