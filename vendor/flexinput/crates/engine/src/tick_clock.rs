// Shared from FlexInput engine/src/thread.rs (MIT), c69f53ad3bca4ed34ef5f2d63509addaa7c767be.
/// Which ticks are due at a wake-up. Ticks are spaced by the sample rate and the
/// wake-ups by the polling rate, on separate clocks. At equal rates, ticks falling
/// due right where the polls land would make jitter give one poll no tick and the
/// next two: an output a whole period late, every so often. So a tick counts from
/// half an interval before it's due, and the schedule drifts onto the wake-ups,
/// which puts that edge as far from them as it can be. Only the phase moves: the
/// pull is too gentle to hold a rate more than about 1% off the wake-ups' (ticks
/// carry a fixed dt, so that would be time running fast), and it only acts while
/// every wake-up gets ticks, since faster wake-ups always find the next tick ahead.
#[derive(Default)]
pub struct TickClock {
    next: Option<Instant>,
    interval: Duration,
    ticked_last: bool,
}

impl TickClock {
    pub fn due(&mut self, now: Instant, interval: Duration) -> u32 {
        // A new rate starts its schedule here.
        let mut next = match self.next {
            Some(next) if self.interval == interval => next,
            _ => now,
        };
        self.interval = interval;
        let mut ticks = 0;
        while next <= now + interval / 2 {
            next += interval;
            ticks += 1;
        }
        if ticks > 0 && self.ticked_last {
            // How far this wake-up is from the last tick it counted, either way.
            let tick = next - interval;
            next = if now >= tick { next + (now - tick) / 64 } else { next - (tick - now) / 64 };
        }
        self.ticked_last = ticks > 0;
        self.next = Some(next);
        ticks
    }
}
