// FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be (MIT).
// Headless seams for engine/src/thread.rs::spawn_processing_thread and
// ui/src/app/threads.rs::spawn_io_thread. No second timer or polling loop.
impl EngineSync {
    pub fn published_frame(&self) -> u64 { self.frame() }
    pub fn complete(&self, n: u64) { self.mark_consumed(n); }

    pub fn wait_next(&self, n: u64, io_hz: u32, waiter: &crate::HrWaiter) {
        let fallback = Duration::from_secs_f64((2.5 / io_hz.max(1) as f64).clamp(0.002, 0.025));
        // An auto-reset event can still be signalled for the frame we just
        // consumed. Recheck the counter rather than processing it twice.
        let deadline = Instant::now() + fallback.min(Duration::from_millis(8));
        while self.frame() == n {
            let Some(left) = deadline.checked_duration_since(Instant::now()) else { break };
            self.wait_kick(left, waiter);
        }
    }
}

pub fn prepare_engine_thread() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_ABOVE_NORMAL,
        };
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
    }
}

impl TickClock {
    pub fn processing_ticks(&mut self, now: Instant, sample_rate: u32) -> (u32, u32, f32) {
        let sr = sample_rate.clamp(100, 16_000);
        let interval = Duration::from_nanos(1_000_000_000 / sr as u64);
        let due = self.due(now, interval);
        let ticks = due.min((sr / 100).max(16));
        (ticks, due - ticks, 1.0 / sr as f32)
    }
}

#[derive(Default)]
pub struct EngineWait {
    misses: u8,
    skip_until: Option<Instant>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WaitResult { Completed, Missed, Skipped }

impl EngineWait {
    pub fn wait(&mut self, sync: &EngineSync, frame: u64, interval: Duration, waiter: &crate::HrWaiter) -> WaitResult {
        if self.skip_until.is_some_and(|t| Instant::now() < t) {
            return WaitResult::Skipped;
        }
        if sync.wait_consumed(frame, interval.mul_f32(0.85), waiter) {
            self.misses = 0;
            WaitResult::Completed
        } else {
            self.misses += 1;
            if self.misses >= 3 {
                self.misses = 0;
                self.skip_until = Some(Instant::now() + Duration::from_secs(1));
            }
            WaitResult::Missed
        }
    }
}

// crates/ui/src/settings.rs, AppSettings::effective_sample_rate_hz.
// The host passes the effective output rate, including display sync.
/// The lowest polling step: a slower engine would skip input.
pub const SAMPLE_RATE_HZ_MIN: u32 = 125;
pub const SAMPLE_RATE_HZ_MAX: u32 = 8000;
pub const SAMPLE_RATE_HZ_DEFAULT: u32 = 2000;

/// How the processing sample rate is decided.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub enum SampleRateMode {
    /// The configured manual rate, as set.
    #[default]
    Manual,
    /// One tick per output: the least CPU.
    SameAsOutput,
    /// Two ticks per output: timers and PWM get twice the resolution for twice
    /// the CPU, and patches measure nearly the same as at any higher rate.
    TwiceOutput,
}
impl SampleRateMode {
    pub fn effective(self, sample_rate_hz: u32, output_hz: u32) -> u32 {
        match self {
            Self::Manual => sample_rate_hz,
            Self::SameAsOutput => output_hz,
            Self::TwiceOutput => output_hz * 2,
        }.clamp(SAMPLE_RATE_HZ_MIN, SAMPLE_RATE_HZ_MAX)
    }
}
