//! Mapper-owned diagnostics. Use original worker timestamps, never dequeue time.
use motion_core::protocol::{IntervalStats, PipelineWindow, StageTiming};
use std::time::{Duration, Instant};

#[derive(Default)]
pub(super) struct Stage {
    last: Option<Instant>,
    samples: u64,
    intervals: IntervalStats,
    m2: f64,
}

impl Stage {
    pub fn record(&mut self, at: Instant) {
        self.samples += 1;
        let Some(previous) = self.last.replace(at) else {
            return;
        };
        let Some(dt) = at.checked_duration_since(previous) else {
            return;
        };
        let us = dt.as_secs_f64() * 1e6;
        let i = &mut self.intervals;
        i.count += 1;
        i.min_us = if i.count == 1 { us } else { i.min_us.min(us) };
        i.max_us = i.max_us.max(us);
        // Welford's population variance, constant space even at 8 kHz.
        let delta = us - i.mean_us;
        i.mean_us += delta / i.count as f64;
        self.m2 += delta * (us - i.mean_us);
    }

    fn finish(&mut self, elapsed: Duration, target_hz: u32) -> StageTiming {
        let samples = std::mem::take(&mut self.samples);
        let mut i = std::mem::take(&mut self.intervals);
        let m2 = std::mem::take(&mut self.m2);
        // Carry the preceding sample across windows so a stall on the
        // boundary remains visible when the next event finally arrives.
        let intervals = (i.count > 0).then(|| {
            i.jitter_us = (m2 / i.count as f64).max(0.0).sqrt();
            i
        });
        StageTiming {
            samples,
            target_hz,
            hz: samples as f64 / elapsed.as_secs_f64(),
            intervals,
        }
    }
}

#[derive(Default)]
pub(super) struct Pipeline {
    pub input: Stage,
    pub mapping: Stage,
    pub output: Stage,
    start: Option<Instant>,
}

impl Pipeline {
    pub fn reset(&mut self, start: Instant) {
        *self = Self {
            start: Some(start),
            ..Default::default()
        };
    }

    pub fn finish(
        &mut self,
        now: Instant,
        polling: u32,
        active: Option<(u32, u32)>,
        dropped: u64,
    ) -> Option<PipelineWindow> {
        let elapsed = now.saturating_duration_since(self.start.replace(now)?);
        if elapsed < Duration::from_millis(500) {
            self.reset(now);
            return None;
        }
        let input = self.input.finish(elapsed, polling);
        let (mapping, output) = if let Some((mapping, output)) = active {
            let mapping = self.mapping.finish(elapsed, mapping);
            let output = if dropped == 0 {
                Some(self.output.finish(elapsed, output))
            } else {
                // A missing telemetry record is not evidence of a missed write.
                self.output = Stage::default();
                None
            };
            (Some(mapping), output)
        } else {
            self.mapping = Stage::default();
            self.output = Stage::default();
            (None, None)
        };
        Some(PipelineWindow {
            duration_ms: elapsed.as_millis() as u64,
            input,
            mapping,
            output,
            dropped_output_records: dropped,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixed_clocks_measure_real_ticks_including_bunched_catch_up() {
        let t = Instant::now();
        let mut p = Pipeline::default();
        p.reset(t);
        for n in 0..8000 {
            let now = t + Duration::from_micros(n * 125);
            p.input.record(now);
            if n % 8 == 0 {
                p.mapping.record(now);
                p.mapping.record(now + Duration::from_micros(10));
                p.output.record(now);
            }
        }
        let w = p
            .finish(t + Duration::from_secs(1), 8000, Some((2000, 4000)), 0)
            .unwrap();
        let m = w.mapping.unwrap();
        let o = w.output.unwrap();
        assert_eq!(
            (w.input.hz, m.hz, o.hz, o.target_hz),
            (8000., 2000., 1000., 4000)
        );
        let i = w.input.intervals.unwrap();
        assert_eq!((i.count, i.mean_us, i.jitter_us), (7999, 125., 0.));
        let j = m.intervals.unwrap();
        assert!((j.jitter_us - 490.).abs() < 0.01);
        assert_eq!((j.min_us, j.max_us), (10., 990.));
    }

    #[test]
    fn boundary_stall_empty_window_and_new_session() {
        let start = Instant::now();
        let s = Duration::from_secs(1);
        let mut p = Pipeline::default();
        p.reset(start);
        p.input.record(start + s / 2);
        let first = p.finish(start + s, 500, None, 0).unwrap();
        assert!(first.mapping.is_none() && first.output.is_none());
        assert!(first.input.intervals.is_none());
        let empty = p.finish(start + s * 2, 500, None, 0).unwrap();
        assert_eq!(empty.input.hz, 0.);
        p.input.record(start + s * 2);
        let next = p.finish(start + s * 3, 500, None, 0).unwrap();
        assert_eq!(next.input.intervals.unwrap().max_us, 1_500_000.);
        p.reset(start + s * 3);
        p.input.record(start + s * 3);
        let fresh = p.finish(start + s * 4, 500, Some((500, 500)), 2).unwrap();
        assert!(fresh.input.intervals.is_none());
        assert!(fresh.output.is_none());
        assert_eq!(fresh.dropped_output_records, 2);
    }

    #[test]
    fn population_deviation_and_non_unit_window() {
        let t = Instant::now();
        let mut stage = Stage::default();
        for us in [0, 100, 250] {
            stage.record(t + Duration::from_micros(us));
        }
        let w = stage.finish(Duration::from_millis(1500), 8000);
        let i = w.intervals.unwrap();
        assert_eq!((w.hz, i.mean_us, i.jitter_us), (2., 125., 25.));
    }
}
