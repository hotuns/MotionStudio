//! DualSense Bluetooth grip waveform transport. Report layout from DS5Dongle
//! (MIT), src/audio.cpp::audio_send_haptics_only, commit 37fe79b66aca.
use super::{stream_waveforms, Bus, Session};
use anyhow::{ensure, Context, Result};
use flexinput_devices::{gyro::dualsense_bt_crc32, sdl_sys::hidapi};
use std::{
    ffi::CString,
    sync::{atomic::AtomicBool, Arc},
    thread,
    time::Duration,
};

const FRAME: usize = 32;
const PERIOD: Duration = Duration::from_nanos(10_666_667); // 32 stereo samples at 3 kHz

fn report(counter: u8, samples: &[u8; 64]) -> [u8; 142] {
    let mut report = [0; 142];
    report[..10].copy_from_slice(&[0x32, counter << 4, 0x91, 4, 0x66, 48, 48, counter, 0x92, 64]);
    report[10..74].copy_from_slice(samples);
    let crc = dualsense_bt_crc32(&report[..138]);
    report[138..].copy_from_slice(&crc.to_le_bytes());
    report
}

struct Output {
    handle: *mut hidapi::SDL_hid_device,
    counter: u8,
    playing: bool,
}
impl Output {
    fn send(&mut self, samples: [[f32; 2]; FRAME]) -> Result<bool> {
        let mut bytes = [0; 64];
        for (dst, sample) in bytes.iter_mut().zip(samples.into_iter().flatten()) {
            *dst = (sample * 128.).round().clamp(-128., 127.) as i8 as u8;
        }
        let playing = bytes.iter().any(|&byte| byte != 0);
        if !playing && !self.playing {
            return Ok(false);
        }
        let frame = report(self.counter, &bytes);
        let count = unsafe { hidapi::SDL_hid_write(self.handle, frame.as_ptr(), frame.len()) };
        ensure!(
            count >= frame.len() as i32,
            "DualSense Bluetooth haptic report write failed ({count})"
        );
        self.playing = playing;
        self.counter = self.counter.wrapping_add(1);
        Ok(true)
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.send([[0.; 2]; FRAME]);
        unsafe { hidapi::SDL_hid_close(self.handle) };
    }
}

pub(crate) fn start(path: &str) -> Result<Session> {
    ensure!(
        !cfg!(test)
            && std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_none()
            && std::env::var("SDL_JOYSTICK_HIDAPI").as_deref() != Ok("0"),
        "Physical haptics disabled"
    );
    let path = CString::new(path)?;
    let bus = Bus::default();
    let cancel = Arc::new(AtomicBool::new(false));
    let state = bus.clone();
    let cancelled = cancel.clone();
    let worker = thread::Builder::new()
        .name("dualsense-bt-haptics".into())
        .spawn(move || {
            let run = || -> Result<()> {
                // Use only the selected game's physical HID interface. SDL's input
                // handle and its trigger/light output remain under their original owner.
                let handle = unsafe { hidapi::SDL_hid_open_path(path.as_ptr()) };
                ensure!(
                    !handle.is_null(),
                    "Cannot open selected Bluetooth DualSense for waveform output"
                );
                let mut output = Output {
                    handle,
                    counter: 0,
                    playing: false,
                };
                stream_waveforms::<3000, 257, FRAME>(&state, &cancelled, PERIOD, |packet| {
                    output.send(packet)
                })
            };
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
            let mut inbox = state.inbox.lock().unwrap();
            inbox.status.error = match result {
                Ok(Ok(())) => None,
                Ok(Err(err)) => Some(format!("{err:#}")),
                Err(_) => Some("Bluetooth waveform worker stopped unexpectedly".into()),
            };
            inbox.status.state = if inbox.status.error.is_some() {
                "error"
            } else {
                "stopped"
            }
            .into();
            inbox.status.queued_ms = 0;
        })
        .context("Start DualSense Bluetooth waveform output")?;
    Ok(Session {
        bus,
        cancel,
        worker: Some(worker),
    })
}
