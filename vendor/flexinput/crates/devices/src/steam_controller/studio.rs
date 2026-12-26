//! Motion Studio's single-slot adapter. Use the same parser, pad tracker,
//! reader, keeper and haptics as the standalone provider, before poll merging.
use super::*;
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};

pub(super) struct Sender(SyncSender<Frame>);
impl Sender {
    pub(super) fn push(&self, report: Report, short: bool) -> bool {
        // An overrun terminates this session. Never silently discard an edge.
        self.0
            .try_send(Frame {
                host_ns: crate::sdl_backend::SdlBackend::event_now_ns(),
                report,
                short,
            })
            .is_ok()
    }
}

#[derive(Clone, Copy)]
pub struct Frame {
    pub host_ns: u64,
    report: Report,
    short: bool,
}

impl Frame {
    pub fn buttons(&self) -> [bool; 30] {
        use bit::*;
        // First 26 match the SDL 3.5 gamepad ABI. Misc3/4 are digital trigger
        // switches on Triton. The four capacitive inputs have separate slots.
        [
            A,
            B,
            X,
            Y,
            MENU,
            STEAM,
            VIEW,
            L3,
            R3,
            L,
            R,
            DPAD_UP,
            DPAD_DOWN,
            DPAD_LEFT,
            DPAD_RIGHT,
            QAM,
            R4,
            L4,
            R5,
            L5,
            LEFT_PAD_CLICK,
            RIGHT_PAD_CLICK,
            0x0800_0000,
            0x0080_0000,
            0,
            0,
            LEFT_STICK_TOUCH,
            RIGHT_STICK_TOUCH,
            LEFT_GRIP_TOUCH,
            RIGHT_GRIP_TOUCH,
        ]
        .map(|mask| self.report.buttons & mask != 0)
    }
    pub fn axes(&self) -> [i16; 6] {
        let [lx, ly, rx, ry] = self.report.sticks;
        let [lt, rt] = self
            .report
            .triggers
            .map(|v| (sdl_trigger(v) * 32767.0).round() as i16);
        [lx, ly.saturating_neg(), rx, ry.saturating_neg(), lt, rt]
    }
    pub fn pads(&self) -> [(bool, f32, f32, f32); 2] {
        std::array::from_fn(|i| {
            let mask = [bit::LEFT_PAD_TOUCH, bit::RIGHT_PAD_TOUCH][i];
            if self.report.buttons & mask == 0 {
                return (false, 0., 0., 0.);
            }
            let [x, y] = self.report.pads[i].map(|v| f32::from(v) / 65536.);
            (
                true,
                0.5 + x,
                0.5 - y,
                (self.report.pressure[i] as f32 / 32768.).min(1.),
            )
        })
    }
    pub fn sensor(&self) -> (u32, bool, [f32; 3], [f32; 3]) {
        let imu = self.report.imu;
        let (gyro, accel) = imu.axes();
        (imu.stamp, self.short, gyro, accel)
    }
    /// Decode a recorded report without opening any device.
    pub fn decode(bytes: &[u8], host_ns: u64) -> Option<Self> {
        let Input::State(report) = parse(bytes)? else {
            return None;
        };
        Some(Self {
            report,
            short: bytes[0] == REPORT_STATE_TIMESTAMP,
            host_ns,
        })
    }
}

pub struct Session {
    slot: Arc<Slot>,
    frames: Receiver<Frame>,
    feedback: Option<SteamHaptics>,
}
impl Session {
    /// Only the exact vendor collection already selected in Studio is eligible.
    /// Never enumerate/open other slots as a replacement for a missing pad.
    pub fn open(path: &str, pid: u16) -> Option<(Self, Frame)> {
        if cfg!(test)
            || std::env::var("SDL_JOYSTICK_HIDAPI").is_ok_and(|v| v == "0")
            || !is_steam_controller(Some(VALVE), Some(pid))
            || path.is_empty()
        {
            return None;
        }
        let api = HidApi::new().ok()?;
        let info = api.device_list().find(|i| {
            i.product_id() == pid
                && is_slot(i)
                && i.path().to_bytes().eq_ignore_ascii_case(path.as_bytes())
        })?;
        let slot = Arc::new(Slot::new(
            info.path().to_string_lossy().into_owned(),
            info.serial_number().unwrap_or_default().into(),
            info.interface_number(),
            pid,
        ));
        let (tx, frames) = sync_channel(512);
        slot.lock().studio = Some(Sender(tx));
        let session = Self {
            slot: slot.clone(),
            frames,
            feedback: None,
        };
        let reader = slot.clone();
        std::thread::Builder::new()
            .name("sc2-read".into())
            .spawn(move || read(reader))
            .ok()?;
        std::thread::Builder::new()
            .name("sc2-keep".into())
            .spawn(move || keep(slot))
            .ok()?;
        let first = session
            .frames
            .recv_timeout(Duration::from_millis(1600))
            .ok()?;
        Some((session, first))
    }
    pub fn connected(&self) -> bool {
        !self.slot.ended.load(Ordering::Acquire) && self.slot.connected()
    }
    pub fn next_frame(&self) -> Option<Frame> {
        self.frames.try_recv().ok()
    }
    pub fn set_click_force(&self, force: [f32; 2]) {
        self.slot.lock().tracking.config.click_force = force;
    }
    pub fn enable_feedback(&mut self, active: bool) {
        if !active {
            self.feedback = None;
        } else if self.feedback.is_none() && self.connected() {
            self.feedback = SteamHaptics::spawn(
                Some(self.slot.path.clone()),
                Some(VALVE),
                Some(self.slot.pid),
            );
        }
    }
    pub fn set(&mut self, pin: &str, value: f32) {
        if let Some(h) = &mut self.feedback {
            h.set(pin, value);
        }
    }
    pub fn clicks(&mut self, triggers: [i16; 2], down: [bool; 2]) {
        if let Some(h) = &mut self.feedback {
            h.poll_triggers(triggers[0] as f32 / 32767., triggers[1] as f32 / 32767.);
            h.poll_pad_clicks(down[0], down[1]);
        }
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.slot.ended.store(true, Ordering::Release);
        self.feedback = None;
    }
}
