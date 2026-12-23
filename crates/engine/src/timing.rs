use crate::profile::TimestampSource;
#[cfg(windows)]
pub use flexinput_virtual::display_clock;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
pub use flexinput_engine::{EngineSync, EngineWait, HrWaiter, SampleRateMode, TickClock, WaitResult, prepare_engine_thread};
pub use flexinput_virtual::io_schedule;

pub const MAX_GAP_NS: u64 = 50_000_000;
pub const MAX_EVENT_AGE_NS: u64 = 100_000_000;
pub const CONTINUOUS_OUTPUT_INTERVAL: Duration = Duration::from_millis(2);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct IoRates {
    pub polling_hz: u32,
    /// Zero uses the input polling rate.
    pub output_hz: u32,
    pub sample_rate_mode: SampleRateMode,
    pub sample_rate_hz: u32,
}

impl Default for IoRates {
    fn default() -> Self {
        Self {
            polling_hz: 500,
            output_hz: 500,
            sample_rate_mode: SampleRateMode::default(),
            sample_rate_hz: flexinput_engine::SAMPLE_RATE_HZ_DEFAULT,
        }
    }
}

impl IoRates {
    pub const MAX_IO_HZ: u32 = 8000;

    pub fn validate(self) -> anyhow::Result<()> {
        anyhow::ensure!(
            (60..=Self::MAX_IO_HZ).contains(&self.polling_hz),
            "输入轮询频率需为 60–8000 Hz"
        );
        anyhow::ensure!(
            self.output_hz == 0 || (60..=Self::MAX_IO_HZ).contains(&self.output_hz),
            "固定输出频率需为 60–8000 Hz"
        );
        anyhow::ensure!(
            (flexinput_engine::SAMPLE_RATE_HZ_MIN..=flexinput_engine::SAMPLE_RATE_HZ_MAX).contains(&self.sample_rate_hz),
            "映射计算频率需为 125–8000 Hz"
        );
        Ok(())
    }

    pub fn fixed_output_hz(self) -> u32 {
        if self.output_hz == 0 {
            self.polling_hz
        } else {
            self.output_hz
        }
    }
}

#[cfg(test)]
mod rate_tests {
    use super::*;

    #[test]
    fn io_rate_limits_defaults_and_follow_mode_round_trip() {
        let defaults = IoRates::default();
        assert_eq!((defaults.polling_hz, defaults.output_hz), (500, 500));
        for (polling_hz, output_hz) in [(60, 8000), (8000, 60), (8000, 0), (8000, 8000), (4000, 4000)] {
            let rates = IoRates { polling_hz, output_hz, ..defaults };
            let stored = serde_json::to_string(&rates).unwrap();
            let restored: IoRates = serde_json::from_str(&stored).unwrap();
            restored.validate().unwrap();
            assert_eq!(restored, rates);
            assert_eq!(restored.fixed_output_hz(), if output_hz == 0 { polling_hz } else { output_hz });
        }
        for (polling_hz, output_hz) in [(0, 0), (59, 500), (8001, 0), (500, 59), (500, 8001)] {
            assert!(IoRates { polling_hz, output_hz, ..defaults }.validate().is_err());
        }
    }
}

/// Carry small overruns forward on the absolute schedule, but skip missed
/// slots instead of issuing back-to-back reports after a stall.
pub fn next_output_deadline(deadline: Instant, now: Instant) -> Instant {
    let next = deadline + CONTINUOUS_OUTPUT_INTERVAL;
    if next <= now {
        now + CONTINUOUS_OUTPUT_INTERVAL
    } else {
        next
    }
}

/// Both clocks are retained. SDL's sensor clock may be synthetic; never subtract
/// it from SDL_GetTicksNS. Compute each interval entirely in one clock domain.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct SampleTime {
    pub host_ns: u64,
    pub sensor_ns: u64,
}

#[derive(Default, Debug, Serialize)]
pub struct ClockStats {
    pub samples: u64,
    pub integrated: u64,
    pub invalid_timestamps: u64,
    pub gaps: u64,
    pub integrated_seconds: f64,
}
pub struct SampleClock {
    source: TimestampSource,
    last: Option<SampleTime>,
    switch_pro: bool,
    batched: bool,
    pub stats: ClockStats,
}
impl SampleClock {
    pub fn new(source: TimestampSource) -> Self {
        Self {
            source,
            last: None,
            switch_pro: false,
            batched: false,
            stats: ClockStats::default(),
        }
    }
    pub fn reset(&mut self) {
        self.last = None;
    }
    pub(crate) fn set_switch_pro(&mut self, enabled: bool) {
        if self.switch_pro != enabled {
            self.reset();
            self.switch_pro = enabled;
            self.batched = false;
        }
    }
    pub(crate) fn reconfigured(&self, source: TimestampSource) -> Self {
        Self {
            switch_pro: self.switch_pro,
            batched: self.batched,
            ..Self::new(source)
        }
    }
    pub fn uses_batch_clock(&self) -> bool {
        self.batched && matches!(self.source, TimestampSource::Host)
    }
    pub(crate) fn timestamp_ns(&self, time: SampleTime) -> u64 {
        if self.batched || matches!(self.source, TimestampSource::Sensor) {
            time.sensor_ns
        } else {
            time.host_ns
        }
    }
    pub fn step(&mut self, time: SampleTime) -> Option<f32> {
        self.stats.samples += 1;
        // Switch Pro full reports deliver three FIFO samples at one host time.
        // Once confirmed, use sensor deltas *across* packets as well as within
        // them. Adding the full host interval would count two samples twice.
        if self.switch_pro {
            if time.host_ns == 0 || self.last.is_some_and(|prev| time.host_ns < prev.host_ns) {
                self.reset();
                self.stats.invalid_timestamps += 1;
                return None;
            }
            if let Some(prev) = self.last {
                if time.host_ns - prev.host_ns > MAX_GAP_NS {
                    self.stats.gaps += 1;
                    self.last = Some(time);
                    return None;
                }
                if time.host_ns == prev.host_ns
                    && prev.sensor_ns != 0
                    && time.sensor_ns > prev.sensor_ns
                    && time.sensor_ns - prev.sensor_ns <= MAX_GAP_NS
                {
                    self.batched = true;
                }
            }
        }
        let now = self.timestamp_ns(time);
        if now == 0 {
            self.batched = false;
            self.last = None;
            self.stats.invalid_timestamps += 1;
            return None;
        }
        let previous = self.last.replace(time)?;
        let last = self.timestamp_ns(previous);
        if last == 0 {
            return None;
        }
        if now <= last {
            self.batched = false;
            self.stats.invalid_timestamps += 1;
            self.last = None;
            return None;
        }
        let delta = now - last;
        if delta > MAX_GAP_NS {
            self.stats.gaps += 1;
            return None;
        }
        self.stats.integrated += 1;
        self.stats.integrated_seconds += delta as f64 * 1e-9;
        Some(delta as f32 * 1e-9)
    }
}

/// Fixed storage: no per-sample heap allocation. Bucket resolution 1 us, >=4096
/// us goes into overflow; percentiles are bucket upper bounds, not promises.
pub struct Histogram {
    buckets: [u64; 4097],
    count: u64,
    max_ns: u64,
}
impl Default for Histogram {
    fn default() -> Self {
        Self {
            buckets: [0; 4097],
            count: 0,
            max_ns: 0,
        }
    }
}
#[derive(Debug, Serialize)]
pub struct Distribution {
    pub count: u64,
    pub p50_us: u64,
    pub p99_us: u64,
    pub max_us: f64,
    pub overflow_4096_us: u64,
}
impl Histogram {
    pub fn add(&mut self, ns: u64) {
        let index = ns.div_ceil(1000).min(4096) as usize;
        self.buckets[index] += 1;
        self.count += 1;
        self.max_ns = self.max_ns.max(ns);
    }
    pub fn summary(&self) -> Distribution {
        let percentile = |p: u64| {
            let target = (self.count * p).div_ceil(100).max(1);
            let mut total = 0;
            for (i, &n) in self.buckets.iter().enumerate() {
                total += n;
                if total >= target {
                    return i as u64;
                }
            }
            0
        };
        Distribution {
            count: self.count,
            p50_us: percentile(50),
            p99_us: percentile(99),
            max_us: self.max_ns as f64 / 1000.0,
            overflow_4096_us: self.buckets[4096],
        }
    }
}
