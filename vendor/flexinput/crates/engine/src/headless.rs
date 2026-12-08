// Studio headless port. Upstream: x-iso/FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be (MIT).
// Only execution/data types: no UI, background host, hardware, audio or sockets.
// Unused helpers remain upstream source to keep rebasing reviewable.
#![allow(dead_code, unused_imports)]
pub mod eval;
pub mod graph;
pub mod hr_timer;
pub use hr_timer::HrWaiter;

mod engine_sync {
    use std::sync::{atomic::Ordering, Arc, Mutex};
    use std::time::{Duration, Instant};

    include!("engine_sync.rs");
    include!("tick_clock.rs");
    include!("headless_schedule.rs");

    impl EngineSync {
        /// Headless consumer wakes on a completed poll or its own output deadline.
        pub fn wait_input(&self, fallback: Duration, waiter: &crate::HrWaiter) {
            self.wait_kick(fallback, waiter);
        }
    }
}
pub use engine_sync::{
    EngineSync, EngineWait, SampleRateMode, TickClock, WaitResult, prepare_engine_thread,
    SAMPLE_RATE_HZ_DEFAULT, SAMPLE_RATE_HZ_MAX, SAMPLE_RATE_HZ_MIN,
};
pub use eval::jsm_motion_curves as motion_curves;
pub mod state;
pub use eval::eval_graph_tick;
pub use graph::{NodeSnap, ProcessingGraph};
pub use state::NodeState;
