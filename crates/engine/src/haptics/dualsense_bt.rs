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
    pending: Option<([u8; 64], [[i16; 2]; 512], std::time::Instant)>,
    double: bool,
    slots: u8,
    encoder: Option<opus::Encoder>,
    grips: bool,
}
impl Output {
    fn send(
        &mut self,
        samples: [[f32; 2]; FRAME],
        front: Option<&[[i16; 2]; 512]>,
        double: bool,
        reset: bool,
    ) -> Result<bool> {
        let mut bytes = [0; 64];
        if self.grips {
            for (dst, sample) in bytes.iter_mut().zip(samples.into_iter().flatten()) {
                *dst = (sample * 128.).round().clamp(-128., 127.) as i8 as u8;
            }
        }
        let double = double && self.encoder.is_some();
        if reset || double != self.double {
            self.pending = None;
            if let Some(enc) = &mut self.encoder {
                if self.playing || double != self.double {
                    enc.reset_state()?;
                }
            }
            self.double = double;
        }
        let playing = bytes.iter().any(|&byte| byte != 0)
            || front.is_some_and(|pcm| pcm.iter().any(|pair| *pair != [0, 0]));
        if !playing && !self.playing && self.pending.is_none() {
            return Ok(false);
        }
        let paired;
        let mut playing = playing;
        let combined;
        let haptic;
        let frame: &[u8] = if double {
            let second = front.context("Missing speaker PCM")?;
            let first = if reset {
                None
            } else {
                self.pending
                    .take()
                    .filter(|p| p.2.elapsed() < super::MAX_AGE)
            };
            if first.is_none() && (!reset || playing) {
                self.pending = Some((bytes, *second, std::time::Instant::now()));
                return Ok(false);
            }
            let (first_grip, first_audio, _) =
                first.unwrap_or(([0; 64], [[0; 2]; 512], std::time::Instant::now()));
            playing |=
                first_grip.iter().any(|&b| b != 0) || first_audio.iter().any(|&p| p != [0; 2]);
            self.slots = self.slots.wrapping_add(2);
            paired = double_report(
                self.encoder.as_mut().unwrap(),
                self.counter,
                self.slots,
                [&first_grip, &bytes],
                [&first_audio, second],
            )?;
            &paired
        } else if let Some(encoder) = &mut self.encoder {
            combined = speaker_report(
                encoder,
                self.counter,
                &bytes,
                front.context("Missing speaker PCM")?,
            )?;
            &combined
        } else {
            haptic = report(self.counter, &bytes);
            &haptic
        };
        let count = unsafe { hidapi::SDL_hid_write(self.handle, frame.as_ptr(), frame.len()) };
        ensure!(
            count >= frame.len() as i32,
            "DualSense Bluetooth haptic report write failed ({count})"
        );
        self.playing = playing;
        if !playing {
            if let Some(encoder) = &mut self.encoder {
                encoder.reset_state()?;
            }
        }
        self.counter = self.counter.wrapping_add(1);
        Ok(true)
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.send([[0.; 2]; FRAME], Some(&[[0; 2]; 512]), self.double, true);
        unsafe { hidapi::SDL_hid_close(self.handle) };
    }
}

// DS5Dongle audio_send_single at 5ecd384b. One 10.667 ms transport interval
// contains 32 stereo grip samples and a 480-sample stereo Opus frame.
fn speaker_report(
    encoder: &mut opus::Encoder,
    counter: u8,
    grips: &[u8; 64],
    front: &[[i16; 2]; 512],
) -> Result<[u8; 398]> {
    let mut frame = [0; 398];
    frame[..13].copy_from_slice(&[
        0x36,
        counter << 4,
        0x91,
        7,
        0xfe,
        48,
        48,
        48,
        48,
        48,
        counter,
        0x92,
        64,
    ]);
    frame[13..77].copy_from_slice(grips);
    frame[77..79].copy_from_slice(&[0x93, 200]);
    encode_speaker(encoder, front, &mut frame[79..279])?;
    let crc = dualsense_bt_crc32(&frame[..394]);
    frame[394..].copy_from_slice(&crc.to_le_bytes());
    Ok(frame)
}

// Dual-slot wire format from sqlCRT/ds5dongle-bl618-opensource f7e36e1,
// src/audio.c. Independent HID sequence and two-slot playback counter.
fn double_report(
    encoder: &mut opus::Encoder,
    seq: u8,
    slots: u8,
    grips: [&[u8; 64]; 2],
    front: [&[[i16; 2]; 512]; 2],
) -> Result<[u8; 547]> {
    let mut frame = [0; 547];
    frame[..12].copy_from_slice(&[
        0x39,
        seq << 4,
        0x91,
        6,
        0x7e,
        48,
        48,
        48,
        48,
        slots,
        0xd2,
        64,
    ]);
    frame[140..142].copy_from_slice(&[0xd3, 200]);
    for i in 0..2 {
        frame[12 + i * 64..76 + i * 64].copy_from_slice(grips[i]);
        encode_speaker(encoder, front[i], &mut frame[142 + i * 200..342 + i * 200])?;
    }
    let crc = dualsense_bt_crc32(&frame[..543]);
    frame[543..].copy_from_slice(&crc.to_le_bytes());
    Ok(frame)
}

fn encode_speaker(
    encoder: &mut opus::Encoder,
    front: &[[i16; 2]; 512],
    dest: &mut [u8],
) -> Result<()> {
    // Match the controller's speaker clock: 512 source frames become 480.
    let mut pcm = [0i16; 960];
    for (i, pair) in pcm.chunks_exact_mut(2).enumerate() {
        let pos = i * 16;
        let ix = pos / 15;
        let frac = (pos % 15) as i32;
        for side in 0..2 {
            pair[side] = ((front[ix][side] as i32 * (15 - frac)
                + front[ix + 1][side] as i32 * frac)
                / 15) as i16;
        }
    }
    ensure!(
        encoder.encode(&pcm, dest)? == 200,
        "Unexpected DualSense Opus packet size"
    );
    Ok(())
}

pub(crate) fn start(path: &str, speaker: bool, grips: bool) -> Result<Session> {
    ensure!(
        !cfg!(test)
            && std::env::var_os("MOTION_STUDIO_DISABLE_PHYSICAL").is_none()
            && std::env::var("SDL_JOYSTICK_HIDAPI").as_deref() != Ok("0"),
        "Physical haptics disabled"
    );
    let path = CString::new(path)?;
    let encoder = if speaker {
        let mut enc =
            opus::Encoder::new(48000, opus::Channels::Stereo, opus::Application::LowDelay)?;
        enc.set_bitrate(opus::Bitrate::Bits(160000))?;
        enc.set_vbr(false)?;
        Some(enc)
    } else {
        None
    };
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
                    pending: None,
                    double: false,
                    slots: 0,
                    encoder,
                    grips,
                };
                stream_waveforms::<3000, 257, FRAME>(
                    &state,
                    &cancelled,
                    PERIOD,
                    speaker,
                    |packet, front, double, reset| output.send(packet, front, double, reset),
                )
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
