// FlexInput c69f53ad3bca4ed34ef5f2d63509addaa7c767be, thread.rs (MIT). Shared by both entry points.
/// Synchronizes the engine with the device-I/O thread; see the comment above.
/// One per process, shared by [`spawn_processing_thread`] and the I/O loop.
pub struct EngineSync {
    /// Input frames the I/O thread has published.
    published: std::sync::atomic::AtomicU64,
    /// The newest published frame the engine has run its due ticks against.
    consumed: std::sync::atomic::AtomicU64,
    #[cfg(windows)]
    kick: windows_sys::Win32::Foundation::HANDLE,
    #[cfg(windows)]
    done: windows_sys::Win32::Foundation::HANDLE,
    #[cfg(not(windows))]
    kicked: (Mutex<bool>, std::sync::Condvar),
    #[cfg(not(windows))]
    done: (Mutex<()>, std::sync::Condvar),
}

// SAFETY: the two HANDLEs are kernel event objects, safe to signal and wait on
// from any thread; they are only closed in Drop.
#[cfg(windows)]
unsafe impl Send for EngineSync {}
#[cfg(windows)]
unsafe impl Sync for EngineSync {}

impl EngineSync {
    pub fn new() -> Arc<Self> {
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Threading::CreateEventW;
            // SAFETY: FFI. Auto-reset, initially unsignaled, unnamed.
            let (kick, done) = unsafe {
                (
                    CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()),
                    CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()),
                )
            };
            Arc::new(Self { published: 0.into(), consumed: 0.into(), kick, done })
        }
        #[cfg(not(windows))]
        {
            Arc::new(Self {
                published: 0.into(),
                consumed: 0.into(),
                kicked: (Mutex::new(false), std::sync::Condvar::new()),
                done: (Mutex::new(()), std::sync::Condvar::new()),
            })
        }
    }

    /// I/O thread: a fresh input frame is published — wake the engine. Call it
    /// AFTER storing the signals. Returns the frame's number for
    /// [`Self::wait_consumed`].
    pub fn input_published(&self) -> u64 {
        let n = self.published.fetch_add(1, Ordering::AcqRel) + 1;
        #[cfg(windows)]
        // SAFETY: FFI on our own event.
        unsafe {
            windows_sys::Win32::System::Threading::SetEvent(self.kick);
        }
        #[cfg(not(windows))]
        {
            *self.kicked.0.lock().unwrap() = true;
            self.kicked.1.notify_one();
        }
        n
    }

    /// I/O thread: wait until the engine has run its due ticks against frame
    /// `n`, for at most `budget`. True if it has.
    pub fn wait_consumed(&self, n: u64, budget: Duration, waiter: &crate::hr_timer::HrWaiter) -> bool {
        let deadline = Instant::now() + budget;
        loop {
            if self.consumed.load(Ordering::Acquire) >= n {
                return true;
            }
            let now = Instant::now();
            if now >= deadline {
                return false;
            }
            #[cfg(windows)]
            waiter.wait_event(self.done, deadline - now);
            #[cfg(not(windows))]
            {
                let _ = waiter;
                let guard = self.done.0.lock().unwrap();
                let _ = self.done.1.wait_timeout(guard, deadline - now);
            }
        }
    }

    /// Engine: the newest frame published so far. Read BEFORE loading the
    /// signals, so the signals loaded are at least that new.
    fn frame(&self) -> u64 {
        self.published.load(Ordering::Acquire)
    }

    /// Engine: the ticks due so far have run against frame `n`.
    fn mark_consumed(&self, n: u64) {
        self.consumed.fetch_max(n, Ordering::AcqRel);
        #[cfg(windows)]
        // SAFETY: FFI on our own event.
        unsafe {
            windows_sys::Win32::System::Threading::SetEvent(self.done);
        }
        #[cfg(not(windows))]
        {
            let _g = self.done.0.lock().unwrap();
            self.done.1.notify_all();
        }
    }

    /// Engine: sleep until the next kick, or `fallback` if none comes.
    fn wait_kick(&self, fallback: Duration, waiter: &crate::hr_timer::HrWaiter) {
        #[cfg(windows)]
        waiter.wait_event(self.kick, fallback);
        #[cfg(not(windows))]
        {
            let _ = waiter;
            let mut kicked = self.kicked.0.lock().unwrap();
            if !*kicked {
                kicked = self.kicked.1.wait_timeout(kicked, fallback).unwrap().0;
            }
            *kicked = false;
        }
    }
}

#[cfg(windows)]
impl Drop for EngineSync {
    fn drop(&mut self) {
        // SAFETY: FFI; created in `new`, not used after drop.
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.kick);
            windows_sys::Win32::Foundation::CloseHandle(self.done);
        }
    }
}
