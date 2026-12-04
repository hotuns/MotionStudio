//! Timestamp adapter only. FlexInput owns reference selection, holds and release.
use crate::motion_config::ButtonStability;
use flexinput_devices::click_gate::SampleClickGate;
use std::time::{Duration, Instant};

struct Native {
    origin: Instant,
    host_ns: u64,
    gate: SampleClickGate,
}

impl Native {
    fn at(&self, ns: u64) -> Instant {
        self.origin + Duration::from_nanos(ns.saturating_sub(self.host_ns))
    }
}

#[derive(Default)]
pub(super) struct Guard {
    held: u8,
    edge: Option<u64>,
    native: Option<Native>,
}

impl Guard {
    pub fn clear_motion(&mut self) {
        self.native = None;
        self.edge = None;
    }

    pub fn buttons(&mut self, c: &ButtonStability, levels: [f32; 8], now: u64, live: bool) {
        let mut next = 0u8;
        for (i, level) in levels.iter().enumerate() {
            let threshold = if self.held & (1 << i) == 0 { 0.2 } else { 0.1 };
            if *level > threshold {
                next |= 1 << i;
            }
        }
        let fire = (c.press && next & !self.held != 0) || (c.release && self.held & !next != 0);
        self.held = next;
        if live && now != 0 && fire {
            // Defer the median calculation to the gyro path. With no intervening
            // sample, the latest edge extends the same hold.
            self.edge = Some(now);
        }
    }

    pub fn sample(&mut self, c: &ButtonStability, imu: [f32; 6], now: u64) -> [f32; 6] {
        let native = self.native.get_or_insert_with(|| Native {
            origin: Instant::now(),
            host_ns: self.edge.unwrap_or(now).min(now),
            gate: SampleClickGate::new(Duration::from_secs_f32(c.recover_ms / 1000.)),
        });
        if let Some(edge) = self.edge.filter(|&t| t <= now) {
            native
                .gate
                .trigger(native.at(edge), Duration::from_secs_f32(c.hold_ms / 1000.));
            self.edge = None;
        }
        native.gate.sample(native.at(now), imu)
    }
}
