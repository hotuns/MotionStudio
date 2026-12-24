//! Diagnostic-only rolling history. No controller samples, window names or PCM.
use super::{Client, Status};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{atomic::Ordering, Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
mod resources;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Default)]
struct Ring(VecDeque<(Instant, Vec<u8>)>);
#[cfg(test)]
#[test]
fn keeps_only_recent_bounded_history() {
    let mut ring = Ring::default();
    for i in 0..4 {
        ring.push(json!(i), 2);
    }
    assert_eq!(ring.export(), vec![json!(2), json!(3)]);
    ring.0.front_mut().unwrap().0 -= Duration::from_secs(7201);
    assert_eq!(ring.export(), vec![json!(3)]);
}
impl Ring {
    fn trim(&mut self, limit: usize) {
        while self.0.len() > limit
            || self
                .0
                .front()
                .is_some_and(|(at, _)| at.elapsed() > Duration::from_secs(7200))
        {
            self.0.pop_front();
        }
    }
    fn push(&mut self, value: Value, limit: usize) {
        if let Ok(bytes) = serde_json::to_vec(&value) {
            self.0.push_back((Instant::now(), bytes));
            self.trim(limit);
        }
    }
    fn export(&mut self) -> Vec<Value> {
        self.trim(usize::MAX);
        self.0
            .iter()
            .filter_map(|(_, v)| serde_json::from_slice(v).ok())
            .collect()
    }
}

#[derive(Default)]
pub struct History {
    samples: Mutex<Ring>,
    events: Mutex<Ring>,
    counts: Mutex<std::collections::BTreeMap<String, u64>>,
}

fn peaks(s: &Status) -> [u64; 4] {
    let t = &s.stats;
    [
        t.sdl_poll_max_us,
        t.queue_max_us,
        t.output_interval_max_us,
        t.output.usb_queue.as_ref().map_or(0, |q| q.peak_wait_us),
    ]
}

fn summary(s: &Status) -> Value {
    let t = &s.stats;
    json!({"state":s.state,"revision":s.revision,"emitting":s.emitting,"mapping_paused":s.mapping_paused,"reconnects":s.reconnects,
        "target":s.output_gamepad.as_ref().map(|p|p.target),
        "performance":t.performance_window,"process_p99_us":t.process_p99_us,
        "queue_p99_us":t.queue_p99_us,"gyro_gap_max_us":t.gyro_host_gap_max_us,
        "sdl_max_us":t.sdl_poll_max_us,"queue_max_us":t.queue_max_us,
        "output_interval_max_us":t.output_interval_max_us,"long_intervals":t.output_long_intervals,
        "gaps":t.gaps,"usb":t.output.usb_queue,
        "audio":s.feedback.haptics.as_ref().map(|h|json!({"route":h.route,"state":h.state,
            "queued_ms":h.queued_ms,"received":h.received_frames,"sent":h.sent_packets,
            "drops":h.dropped_frames,"callback_drops":h.callback_drops,"underruns":h.underrun_samples,
            "max_write_us":h.max_write_us,"max_interval_us":h.max_interval_us,"error":h.error}))})
}
impl History {
    pub fn export(&self) -> Value {
        let samples = self.samples.lock().unwrap().export();
        let events = self.events.lock().unwrap().export();
        json!({"interval_ms":5000,"samples":samples,"events":events,"session_counts":*self.counts.lock().unwrap()})
    }
    pub(super) fn event(&self, text: &str) {
        let kind = text.split_whitespace().next().unwrap_or("unknown");
        if matches!(
            kind,
            "attached"
                | "released"
                | "pending"
                | "recovered"
                | "detach_error"
                | "audio_open"
                | "audio_closed"
                | "audio_disabled"
                | "audio_error"
                | "audio_close_pending"
                | "audio_start_failed"
                | "input_lost"
        ) {
            *self.counts.lock().unwrap().entry(kind.into()).or_default() += 1;
        }
        self.events.lock().unwrap().push(
            json!({"at_ms":now(),"detail":text.chars().take(320).collect::<String>()}),
            512,
        );
    }
    pub(super) fn transition(&self, prev: &Status, s: &Status) {
        let spike = peaks(prev)
            .into_iter()
            .zip(peaks(s))
            .any(|(a, b)| [20000, 50000, 100000].iter().any(|&t| a < t && b >= t));
        if spike
            || prev.emitting != s.emitting
            || prev.mapping_paused != s.mapping_paused
            || prev.state != s.state
            || prev.revision != s.revision
            || prev.reconnects != s.reconnects
        {
            self.events.lock().unwrap().push(
                json!({"at_ms":now(),"spike":spike,
                "before":summary(prev),"after":summary(s)}),
                512,
            );
        }
    }
}
pub(super) fn start(client: &Arc<Client>) {
    let weak = Arc::downgrade(client);
    std::thread::spawn(move || {
        while let Some(c) = weak.upgrade() {
            if c.stopping.load(Ordering::Relaxed) {
                break;
            }
            let pid = c.child.lock().unwrap().as_ref().map(|child| child.id());
            let at = now();
            let generation = c.generation.load(Ordering::Relaxed);
            let (status, age) = {
                let s = c.snapshot.lock().unwrap();
                (
                    s.status.clone(),
                    s.status_seen.map(|t| t.elapsed().as_millis() as u64),
                )
            };
            let sample = json!({"at_ms":at,"generation":generation,"engine_pid":pid,
                "status_age_ms":age,"mapping":summary(&status),"resources":resources::sample(pid)});
            c.history.samples.lock().unwrap().push(sample, 1440);
            drop(c);
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}
