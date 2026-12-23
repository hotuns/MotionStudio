#[cfg(windows)]
use motion_core::timing::display_clock;
use motion_core::{
    protocol::DisplaySyncStatus,
    timing::{
        io_schedule::{IoPass, IoSchedule},
        EngineSync, HrWaiter, IoRates,
    },
};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[cfg(windows)]
const SYNC: display_clock::OutputSync = display_clock::OutputSync {
    per_frame: 4,
    phase: 0.125,
    follow_vrr: true,
};

pub(crate) struct IoClock {
    schedule: IoSchedule,
    waiter: HrWaiter,
    pub(crate) input_ready: Arc<EngineSync>,
    rates: IoRates,
    #[cfg(windows)]
    enabled: bool,
    #[cfg(windows)]
    precise: display_clock::PreciseWait,
}

impl IoClock {
    pub fn new(now: Instant) -> Self {
        Self {
            schedule: IoSchedule::output_only(now),
            waiter: HrWaiter::new(),
            input_ready: EngineSync::new(),
            rates: IoRates::default(),
            #[cfg(windows)]
            enabled: false,
            #[cfg(windows)]
            precise: display_clock::PreciseWait::default(),
        }
    }

    pub fn drive_input(&mut self, rates: IoRates, display: bool) {
        self.rates = rates;
        self.schedule = IoSchedule::new(Instant::now());
        self.set_enabled(display);
    }

    pub fn reset(&mut self, now: Instant) {
        self.schedule = IoSchedule::output_only(now);
    }

    pub fn set_rates(&mut self, rates: IoRates) {
        self.rates = rates;
        self.reset(Instant::now());
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        #[cfg(windows)]
        if self.enabled != enabled {
            self.enabled = enabled;
            display_clock::set_sync(enabled.then_some(SYNC));
        }
        #[cfg(not(windows))]
        let _ = enabled;
    }

    pub fn mapping_hz(&self) -> u32 {
        self.rates.sample_rate_mode.effective(self.rates.sample_rate_hz, self.output_hz())
    }

    pub(crate) fn output_hz(&self) -> u32 {
        #[cfg(windows)]
        if self.enabled {
            return display_clock::output_hz(SYNC.per_frame).clamp(30, 4000);
        }
        self.rates.fixed_output_hz()
    }

    fn display_tick(&self, interval: Duration) -> Option<Instant> {
        #[cfg(windows)]
        if self.enabled {
            return display_clock::next_tick(self.schedule.display_after(interval), SYNC);
        }
        #[cfg(not(windows))]
        let _ = interval;
        None
    }

    /// Live output predicts display deadlines on the device thread only.
    /// The mapper just needs a budget for draining FIFO events.
    pub fn mapping_slice(&mut self, now: Instant) -> IoPass {
        let interval = Duration::from_nanos(1_000_000_000 / u64::from(self.output_hz()));
        self.begin_at(now, interval, None)
    }

    pub fn begin(&mut self, now: Instant) -> IoPass {
        let interval = Duration::from_nanos(1_000_000_000 / u64::from(self.output_hz()));
        self.begin_at(now, interval, self.display_tick(interval))
    }

    fn begin_at(&mut self, now: Instant, interval: Duration, tick: Option<Instant>) -> IoPass {
        let poll_interval = Duration::from_nanos(1_000_000_000 / u64::from(self.rates.polling_hz));
        #[cfg(windows)]
        let margin = self.precise.margin();
        #[cfg(not(windows))]
        let margin = Duration::ZERO;
        self.schedule
            .begin(now, poll_interval, interval, tick, margin)
    }

    pub fn wait_mapping(&self, frame: u64) {
        self.input_ready.wait_next(frame, self.rates.polling_hz.max(self.output_hz()), &self.waiter);
    }

    pub fn wait_until(&mut self, deadline: Instant) {
        if let Some(left) = deadline.checked_duration_since(Instant::now()) {
            self.input_ready.wait_input(left, &self.waiter);
        }
    }

    pub fn begin_flush(&mut self, pass: IoPass) {
        self.schedule.prepared_output(pass, Instant::now());
        #[cfg(windows)]
        if let Some(deadline) = pass.display_tick {
            self.precise
                .until(deadline, |duration| self.waiter.wait(duration));
        }
        self.schedule.flushed(Instant::now());
    }

    /// Keep a small slice for fresh events even when an output slot is already late.
    pub fn drain_limit(pass: IoPass, drain_start: Instant) -> Option<Instant> {
        if !pass.output_due {
            return None;
        }
        let budget = (pass.output_interval / 2).min(Duration::from_micros(750));
        let minimum = (pass.output_interval / 8).min(Duration::from_micros(100));
        let limit = (pass.started + budget).max(drain_start + minimum);
        Some(pass.display_tick.map_or(limit, |t| t.min(limit)))
    }

    pub fn output_due_at(&mut self, pass: IoPass, now: Instant) -> bool {
        // Reuse this pass's display prediction. The native clock accounts for
        // lead time and slack without taking the display lock for every event.
        self.begin_at(now, pass.output_interval, pass.display_tick).output_due
    }

    pub fn finish_live(&mut self, pass: IoPass) {
        let tick = self.display_tick(pass.output_interval);
        let wake = self.schedule.finish(pass, Instant::now(), tick);
        // A 0.125–0.5 ms period can fit entirely inside one Windows timer
        // overshoot. Use FlexInput's calibrated sleep/spin on the sole I/O clock.
        #[cfg(windows)]
        if self.rates.polling_hz.max(self.output_hz()) > 1000 {
            self.precise.until(wake, |d| self.waiter.wait(d));
            return;
        }
        self.wait_until(wake);
    }

    pub fn finish(&mut self, pass: IoPass, backlog: bool, stop_at: Option<Instant>) {
        let tick = self.display_tick(pass.output_interval);
        let wake = self.schedule.finish(pass, Instant::now(), tick);
        if !backlog {
            self.wait_until(stop_at.map_or(wake, |stop| stop.min(wake)));
        }
    }

    pub fn status(&self) -> Option<DisplaySyncStatus> {
        #[cfg(windows)]
        if self.enabled {
            let status = display_clock::status()?;
            return Some(DisplaySyncStatus {
                live: status.live,
                frame_hz: status.frame_hz.round() as u32,
                reports_per_frame: SYNC.per_frame,
                vrr: status.vrr,
                fallback_hz: self.output_hz(),
            });
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_and_follow_output_use_125_us_slots_at_8khz() {
        use motion_core::timing::SampleRateMode;
        let start = Instant::now();
        for (polling_hz, output_hz) in [(8000, 0), (8000, 8000), (1000, 8000), (8000, 1000)] {
            let rates = IoRates { polling_hz, output_hz, sample_rate_mode: SampleRateMode::SameAsOutput, ..Default::default() };
            rates.validate().unwrap();
            let mut clock = IoClock::new(start);
            clock.drive_input(rates, false);
            clock.schedule = IoSchedule::new(start);
            let hz = rates.fixed_output_hz();
            assert_eq!(clock.mapping_hz(), hz);
            for slot in 0..8000 {
                let now = start + Duration::from_micros(slot * 125);
                let pass = clock.begin(now);
                assert_eq!(pass.input_due, slot % (8000 / u64::from(polling_hz)) == 0);
                assert_eq!(pass.output_due, slot % (8000 / u64::from(hz)) == 0);
                assert_eq!(clock.schedule.finish(pass, now, None), now + Duration::from_micros(125));
            }
            clock.rates.sample_rate_mode = SampleRateMode::TwiceOutput;
            assert_eq!(clock.mapping_hz(), (hz * 2).min(8000));
        }
    }

    #[test]
    fn input_wakes_do_not_install_a_second_poll_deadline() {
        let start = Instant::now();
        let mut clock = IoClock::new(start);
        let output = Duration::from_millis(8);
        let pass = clock.begin_at(start, output, None);
        assert!(pass.output_due && !pass.input_due);
        assert_eq!(clock.schedule.finish(pass, start, None), start + output);
        let early = clock.begin_at(start + Duration::from_millis(2), output, None);
        assert!(!early.output_due && !early.input_due);
        assert_eq!(early.wake, start + output);
    }

    #[test]
    fn slow_pump_leaves_a_short_slice_without_crossing_a_display_tick() {
        let start = Instant::now();
        let period = Duration::from_millis(1);
        let mut schedule = IoSchedule::new(start);
        let pass = schedule.begin(start, period, period, None, Duration::ZERO);
        let us = |n| start + Duration::from_micros(n);
        assert_eq!(IoClock::drain_limit(pass, us(25)), Some(us(500)));
        assert_eq!(IoClock::drain_limit(pass, us(900)), Some(us(1000)));
        let sync = schedule.begin(start, period, period, Some(us(930)), Duration::ZERO);
        assert_eq!(IoClock::drain_limit(sync, us(900)), Some(us(930)));
    }
}
