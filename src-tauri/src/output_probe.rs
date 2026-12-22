//! Read-only UI observer, outside the engine's sampling and output loops.
use crate::{background, client::Snapshot, installers, runtime, text, AppState};
use motion_core::{
    engine::PadState,
    profile::GamepadTarget,
    visibility::probe::{Observer, Reading, Target},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    revision: u64,
    reconnects: u64,
    target: GamepadTarget,
    #[serde(default)]
    refresh: bool,
}

#[derive(Serialize)]
pub struct Frame {
    sent: Option<PadState>,
    reading: Reading,
}

// A request from an old tab cannot take ownership of the new mapping's pad.
#[derive(PartialEq, Eq)]
struct Identity {
    restart: u32,
    revision: u64,
    reconnects: u64,
    target: Target,
}
impl Request {
    fn identity(self, snapshot: &Snapshot) -> Option<Identity> {
        let s = &snapshot.status;
        if !snapshot.engine_ready
            || snapshot.status_seen?.elapsed() > Duration::from_secs(2)
            || self.revision != s.revision
            || self.reconnects != s.reconnects
            || self.target != s.output_gamepad.as_ref()?.target
        {
            return None;
        }
        Some(Identity {
            restart: snapshot.restart_count,
            revision: s.revision,
            reconnects: s.reconnects,
            target: Target::from_status(s)?,
        })
    }
}

struct Live {
    id: Identity,
    observer: Observer,
    viewers: HashMap<Uuid, Instant>,
}
#[derive(Default, Clone)]
pub struct Monitor(Arc<Mutex<Option<Live>>>);

#[tauri::command]
pub async fn output_probe(
    window: WebviewWindow,
    state: State<'_, AppState>,
    monitor: State<'_, Monitor>,
    viewer: Uuid,
    request: Option<Request>,
) -> Result<Option<Frame>, String> {
    if window.label() != "main" {
        return Err("Main window only".into());
    }
    let app = window.app_handle().clone();
    let client = state.client.clone();
    let monitor = monitor.inner().clone();
    background(move || {
        let mut slot = monitor.0.lock().map_err(text)?;
        if let Some(current) = slot.as_mut() {
            current
                .viewers
                .retain(|_, last| last.elapsed() < Duration::from_secs(2));
            if request.is_none() {
                current.viewers.remove(&viewer);
            }
            if current.viewers.is_empty() || !current.observer.alive() {
                slot.take();
            }
        }
        let Some(request) = request else {
            return Ok(None);
        };
        let snapshot = || client.snapshot.lock().map_err(text);
        let Some(id) = request.identity(&*snapshot()?) else {
            return Ok(None);
        };
        // An explicit recheck must also reopen the physical interfaces if
        // another panel is still subscribed to this session.
        if request.refresh || slot.as_ref().is_some_and(|s| s.id != id) {
            slot.take();
        }
        if slot.is_none() {
            let path = runtime::probe_path(&app)?;
            let _verified = installers::verify_probe(&path)?;
            let observer = Observer::start(&path, &id.target).map_err(text)?;
            *slot = Some(Live {
                id,
                observer,
                viewers: HashMap::new(),
            });
        }
        let live = slot.as_mut().unwrap();
        let reading = match live.observer.sample() {
            Ok(value) => value,
            Err(e) => {
                slot.take();
                return Err(text(e));
            }
        };
        live.viewers.insert(viewer, Instant::now());
        let current = snapshot()?;
        if request.identity(&current).as_ref() != Some(&live.id) {
            drop(current);
            slot.take();
            return Ok(None);
        }
        // Both sides are snapshots. No equality claim for simultaneous edges.
        let sent = current.status.output_preview.as_ref().and_then(|p| p.pad);
        Ok(Some(Frame { sent, reading }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::output::{GamepadBackend, GamepadStatus};

    #[test]
    fn only_current_emitting_session_can_be_observed() {
        let mut snap = Snapshot::default();
        snap.engine_ready = true;
        snap.status_seen = Some(Instant::now());
        let r = Request {
            revision: 7,
            reconnects: 1,
            target: GamepadTarget::Xbox360,
            refresh: false,
        };
        snap.status.state = "running".into();
        snap.status.revision = 7;
        snap.status.reconnects = 1;
        snap.status.emitting = true;
        assert!(r.identity(&snap).is_none());
        snap.status.output_gamepad = Some(GamepadStatus {
            target: r.target,
            backend: GamepadBackend::HidMaestro,
            connected: true,
            player_index: None,
            sensor_queue_drops: None,
            protected_devices: vec!["mock".into()],
        });
        let first = r.identity(&snap).unwrap();
        snap.restart_count += 1;
        assert!(r.identity(&snap).unwrap() != first);
        snap.status
            .output_gamepad
            .as_mut()
            .unwrap()
            .protected_devices = vec!["other".into()];
        snap.restart_count -= 1;
        assert!(r.identity(&snap).unwrap() != first);
        for mode in [
            "observing",
            "waiting",
            "faulted",
            "idle",
            "capturing",
            "preparing_output",
        ] {
            snap.status.state = mode.into();
            assert!(r.identity(&snap).is_none());
        }
        snap.status.state = "running".into();
        assert!(Request { revision: 6, ..r }.identity(&snap).is_none());
        assert!(Request { reconnects: 0, ..r }.identity(&snap).is_none());
        assert!(Request {
            target: GamepadTarget::DualSense,
            ..r
        }
        .identity(&snap)
        .is_none());
        snap.status.ui_navigation = true;
        assert!(r.identity(&snap).is_none());
        snap.status.ui_navigation = false;
        snap.status.binding_capture = true;
        assert!(r.identity(&snap).is_none());
        snap.status.binding_capture = false;
        snap.status.emitting = false;
        assert!(r.identity(&snap).is_none());
        snap.status.emitting = true;
        snap.status_seen = Some(Instant::now() - Duration::from_secs(5));
        assert!(r.identity(&snap).is_none());
        assert!(serde_json::from_str::<Request>(
            r#"{"revision":7,"reconnects":1,"target":"xbox_360","path":"anything"}"#
        )
        .is_err());
    }
}
