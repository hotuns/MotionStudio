//! Only the key/mouse worker records waits. The nonblocking stream path never
//! touches this history. The once-per-second reader must not stall delivery.
use crate::output::AckStats;
use std::{
    sync::atomic::{AtomicU64, Ordering::Relaxed},
    time::Duration,
};

const WINDOW: usize = 256;

pub(super) struct History {
    identity: AckStats,
    samples: [AtomicU64; WINDOW],
    count: AtomicU64,
    peak: AtomicU64,
    slow: [AtomicU64; 4],
    timeouts: AtomicU64,
}

impl History {
    pub fn new(identity: AckStats) -> Self {
        Self {
            identity,
            samples: std::array::from_fn(|_| AtomicU64::default()),
            count: AtomicU64::default(),
            peak: AtomicU64::default(),
            slow: Default::default(),
            timeouts: AtomicU64::default(),
        }
    }

    pub fn record(&self, elapsed: Duration, release_timeout: bool) {
        let us = elapsed.as_micros() as u64;
        self.samples[self.count.load(Relaxed) as usize % WINDOW].store(us, Relaxed);
        self.count.fetch_add(1, Relaxed);
        self.peak.fetch_max(us, Relaxed);
        for (limit, count) in [5000, 20000, 50000, 100000].into_iter().zip(&self.slow) {
            if us < limit {
                break;
            }
            count.fetch_add(1, Relaxed);
        }
        if release_timeout {
            self.timeouts.fetch_add(1, Relaxed);
        }
    }

    pub fn snapshot(&self) -> AckStats {
        let waits = self.count.load(Relaxed);
        let n = (waits as usize).min(WINDOW);
        let mut values = [0; WINDOW];
        for (value, sample) in values[..n].iter_mut().zip(&self.samples) {
            *value = sample.load(Relaxed);
        }
        let p99 = if n == 0 {
            0
        } else {
            *values[..n]
                .select_nth_unstable((99 * n).div_ceil(100) - 1)
                .1
        };
        AckStats {
            waits,
            wait_p99_us: p99,
            wait_peak_us: self.peak.load(Relaxed),
            over_5_ms: self.slow[0].load(Relaxed),
            over_20_ms: self.slow[1].load(Relaxed),
            over_50_ms: self.slow[2].load(Relaxed),
            over_100_ms: self.slow[3].load(Relaxed),
            release_timeouts: self.timeouts.load(Relaxed),
            ..self.identity.clone()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ack_window_expires_without_losing_lifetime_peaks() {
        let history = History::new(Default::default());
        for ms in [5, 20, 50, 100, 500] {
            history.record(Duration::from_millis(ms), ms == 500);
        }
        for _ in 0..WINDOW {
            history.record(Duration::from_micros(272), false);
        }
        let stats = history.snapshot();
        assert_eq!((stats.wait_p99_us, stats.wait_peak_us), (272, 500000));
        assert_eq!(
            [
                stats.over_5_ms,
                stats.over_20_ms,
                stats.over_50_ms,
                stats.over_100_ms
            ],
            [5, 4, 3, 2]
        );
        assert_eq!(stats.release_timeouts, 1);
    }
}
