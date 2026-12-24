//! Studio lifecycle adapter over the pinned FlexInput composite USB backend.
use crate::{
    engine::{ImuState, PadState},
    feedback::FeedbackFrame,
    output::{GamepadBackend, GamepadStatus, Sink},
    profile::GamepadTarget,
};
use anyhow::{ensure, Result};
use flexinput_core::haptic_pcm::HapticConverter;
use flexinput_virtual::{composite_device::CompositeDevice, VirtualDevice};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// The USB device owns the callback. Its physical consumer can come and go.
/// No audio is queued across a disconnect. Swapping waits for any in-flight
/// write to finish before shutting down the old physical worker.
#[derive(Default)]
pub struct PcmRoute(Arc<Mutex<Option<flexinput_usbip::PcmSink>>>);

impl PcmRoute {
    pub fn sink(&self) -> flexinput_usbip::PcmSink {
        let route = self.0.clone();
        Box::new(move |bytes| {
            if let Ok(mut current) = route.try_lock() {
                if let Some(sink) = current.as_mut() {
                    sink(bytes);
                }
            }
        })
    }

    pub fn replace(&self, next: Option<flexinput_usbip::PcmSink>) {
        let old = std::mem::replace(&mut *self.0.lock().unwrap_or_else(|e| e.into_inner()), next);
        drop(old);
    }
}

// A game can stream grip PCM without issuing any HID rumble commands.
// The SDL rumble API takes two magnitudes; let the upstream converter extract
// them from the rear channels. Speaker samples never enter the rumble mix.
#[derive(Default)]
struct GripStream {
    converter: HapticConverter,
    last_pcm: Option<Instant>,
    active: bool,
}

const PCM_TIMEOUT: Duration = Duration::from_millis(50);

#[derive(Clone, Default)]
pub struct GripRumble(Arc<Mutex<GripStream>>);

impl GripRumble {
    pub fn pcm_sink(
        &self,
        mut speaker: Option<flexinput_usbip::PcmSink>,
    ) -> flexinput_usbip::PcmSink {
        let bus = self.clone();
        Box::new(move |pcm| {
            if let Some(sink) = &mut speaker {
                sink(pcm);
            }
            let mut stream = bus.0.lock().unwrap();
            if !stream.active {
                return;
            }
            let now = Instant::now();
            if pcm.is_empty()
                || stream
                    .last_pcm
                    .is_some_and(|t| now.duration_since(t) >= PCM_TIMEOUT)
            {
                stream.converter = HapticConverter::new();
                stream.last_pcm = None;
            }
            if !pcm.is_empty() && pcm.len() % 8 == 0 {
                stream.converter.push_pcm(pcm);
                stream.last_pcm = Some(now);
            }
        })
    }

    pub fn levels(&self, active: bool) -> [f32; 2] {
        let mut stream = self.0.lock().unwrap();
        stream.active = active;
        if let Some(last) = stream.last_pcm {
            if active && last.elapsed() < PCM_TIMEOUT {
                return stream.converter.amplitudes();
            }
            stream.last_pcm = None;
            stream.converter = HapticConverter::new();
        }
        [0.; 2]
    }
}

pub(crate) const KEY: &str = "motion-studio.dualsense";
mod lifecycle;
pub use lifecycle::recover;
/// Read-only presence check; does not open or attach a virtual USB device.
pub fn host_controller_available() -> bool {
    flexinput_usbip::vhci::is_available()
}
pub fn probe() -> Result<()> {
    ensure!(
        std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_none()
            && std::env::var("SDL_JOYSTICK_HIDAPI").as_deref() != Ok("0"),
        "Native output is disabled for this session"
    );
    ensure!(
        host_controller_available(),
        "虚拟 DualSense 需要 USB/IP 虚拟主控制器，请在「组件管理 → 虚拟输出驱动」检查驱动详情。"
    );
    Ok(())
}
pub struct DualSenseSink {
    device: lifecycle::Attached,
    protected: Vec<String>,
}
impl DualSenseSink {
    pub fn new(pcm: Option<flexinput_usbip::PcmSink>) -> Result<Self> {
        probe()?;
        lifecycle::ready()?;
        let mut device = lifecycle::Attached::new(CompositeDevice::attach_existing(
            KEY,
            flexinput_usbip::profiles::DUALSENSE_COMPOSITE_JSON,
            pcm,
        )
        .map_err(anyhow::Error::msg)?)?;
        let protected = crate::visibility::wait_for_composite(&flexinput_usbip::serial_for(KEY))?;
        device.remember_parent(&protected);
        ensure!(
            device.host_connected(),
            "Virtual DualSense USB connection was lost during startup"
        );
        Ok(Self { device, protected })
    }
}
impl Sink for DualSenseSink {
    fn stats(&self) -> crate::output::OutputStats {
        let usb_queue = self.device.input_queue_stats().map(|(depth, peak_depth, peak_wait_us)| {
            crate::output::UsbQueueStats { depth, peak_depth, peak_wait_us }
        });
        crate::output::OutputStats { usb_queue, ..Default::default() }
    }
    fn feedback(&mut self) -> Option<FeedbackFrame> {
        let mut frame = FeedbackFrame::read(&mut *self.device);
        frame.speaker_test = self.device.take_speaker_test_update();
        frame.grip_updates = self.device.take_grip_updates();
        frame.trigger_updates = self.device.take_trigger_updates();
        Some(frame)
    }
    fn poll(&mut self) -> Result<()> {
        ensure!(
            self.device.host_connected(),
            "Virtual DualSense USB connection lost"
        );
        Ok(())
    }
    fn gamepad_status(&self) -> Option<GamepadStatus> {
        Some(GamepadStatus {
            target: GamepadTarget::DualSense,
            backend: GamepadBackend::UsbIp,
            connected: self.device.host_connected(),
            player_index: None,
            sensor_queue_drops: self.device.sensor_queue_drops(),
            protected_devices: self.protected.clone(),
        })
    }
    fn protected_devices(&self) -> Vec<String> {
        self.protected.clone()
    }
    fn gamepad(&mut self, pad: PadState) -> Result<()> {
        self.poll()?;
        crate::flex_output::write_pad(&mut *self.device, pad);
        self.device.send("btn_mute", flexinput_core::Signal::Bool(pad.mic_mute));
        let contacts = pad.touches.map(|point| point.map(|xy| xy.map(crate::engine::axis_from_i16)));
        self.device.set_touch_contacts(contacts);
        self.device.flush();
        Ok(())
    }
    fn stage_imu(&mut self, state: ImuState) -> Result<()> {
        match state {
            ImuState::Sample(sample) => {
                self.device
                    .set_imu_sample(sample.timestamp_ns, sample.gyro_dps, sample.accel_g);
            }
            ImuState::Neutral => self.device.clear_imu(true),
            ImuState::Off => self.device.clear_imu(false),
        }
        Ok(())
    }
    fn idle_gamepad(&mut self) -> Result<()> {
        self.poll()?;
        self.device.flush_idle();
        Ok(())
    }
    fn button(&mut self, _: &str, _: bool) -> Result<()> {
        anyhow::bail!("DualSense requires a keyboard/mouse companion sink")
    }
    fn mouse(&mut self, _: i32, _: i32) -> Result<()> {
        anyhow::bail!("DualSense requires a keyboard/mouse companion sink")
    }
}
impl Drop for DualSenseSink {
    fn drop(&mut self) {
        self.device.reset_outputs();
    }
}

#[cfg(test)]
#[test]
fn usb_callback_discards_offline_pcm_and_never_replays_to_a_new_consumer() {
    let route = PcmRoute::default();
    let mut usb = route.sink();
    let received = Arc::new(Mutex::new(Vec::new()));
    for id in [1u8, 2] {
        let log = received.clone();
        route.replace(Some(Box::new(move |bytes| {
            log.lock().unwrap().push((id, bytes.to_vec()));
        })));
        usb(&[id]);
        usb(&[]);
        route.replace(None);
        usb(&[99]);
    }
    assert_eq!(*received.lock().unwrap(), [(1, vec![1]), (1, vec![]), (2, vec![2]), (2, vec![])]);
}
