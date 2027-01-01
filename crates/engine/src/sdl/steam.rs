//! Selected SC2 only. SDL still owns discovery and the monotonic clock.
//! During native capture no SDL input or duplicate sensor events enter the FIFO.
use super::{Device, InputOrigin, BUTTONS};
use crate::touchpad::steam::Settings;
use flexinput_devices::{
    raw::{RawEvent, SampleTime},
    steam_controller::studio::{Frame, Session},
    steam_haptics::is_steam_controller,
};
use std::collections::VecDeque;

pub fn supported(device: &Device) -> bool {
    device.gamepad
        && device.origin != InputOrigin::Virtual
        && device.open_error.is_none()
        && is_steam_controller(Some(device.vendor), Some(device.product))
}
pub fn native(device: &Device) -> bool {
    supported(device) && device.buttons.iter().any(|key| key == "cap_l")
}

fn trigger_click_edges(enabled: bool) -> flexinput_core::automap::TriggerEdges {
    if enabled {
        flexinput_core::automap::trigger_edges(0.9, (0., 1.), 0.05)
    } else {
        Default::default()
    }
}

#[derive(Default)]
struct Decoder {
    last: Option<Frame>,
    stamp: Option<(u32, bool)>,
    sensor_ns: u64,
}

impl Decoder {
    fn push(&mut self, frame: Frame, sensors: bool, out: &mut VecDeque<RawEvent>) {
        let time = SampleTime {
            host_ns: frame.host_ns,
            sensor_ns: 0,
        };
        let prior = self.last.replace(frame);
        let buttons = prior.map(|f| f.buttons());
        for (i, down) in frame.buttons().into_iter().enumerate() {
            if buttons.is_none_or(|v| v[i] != down) {
                out.push_back(RawEvent::Button {
                    time,
                    index: i as u8,
                    down,
                });
            }
        }
        let axes = prior.map(|f| f.axes());
        for (i, mut value) in frame.axes().into_iter().enumerate() {
            if axes.is_none_or(|v| v[i] != value) {
                // FlexInput's SDL conversion maps raw 32767 to 32766.
                // Restore the endpoint before JSM tests for exactly 1.0.
                if i >= 4 && value == i16::MAX - 1 {
                    value = i16::MAX;
                }
                out.push_back(RawEvent::Axis {
                    time,
                    index: i as u8,
                    value,
                });
            }
        }
        let pads = prior.map(|f| f.pads());
        for (i, contact) in frame.pads().into_iter().enumerate() {
            if pads.is_none_or(|v| v[i] != contact) {
                let (active, x, y, pressure) = contact;
                out.push_back(RawEvent::Touch {
                    time,
                    pad: i as u8,
                    finger: 0,
                    active,
                    x,
                    y,
                    pressure,
                });
            }
        }
        if !sensors {
            self.stamp = None;
            return;
        }
        // Triton 0x47 counts 32 µs per u16 tick. USB/BLE 0x42/0x45
        // count 1 µs per u32 tick. Unwrap in the original counter width.
        let (stamp, short, gyro, accel) = frame.sensor();
        let delta = match self.stamp.replace((stamp, short)) {
            Some((old, width)) if width == short => {
                if stamp == old {
                    return;
                }
                if short {
                    u64::from((stamp as u16).wrapping_sub(old as u16)) * 32_000
                } else {
                    u64::from(stamp.wrapping_sub(old)) * 1_000
                }
            }
            _ if stamp == 0 => return,
            _ => u64::from(stamp) * if short { 32_000 } else { 1_000 },
        };
        self.sensor_ns = self.sensor_ns.saturating_add(delta);
        let time = SampleTime {
            sensor_ns: self.sensor_ns,
            ..time
        };
        out.push_back(RawEvent::Accel { time, value: accel });
        out.push_back(RawEvent::Gyro { time, value: gyro });
    }
}

pub(super) struct Input {
    session: Session,
    decoder: Decoder,
    pub sensors: bool,
    desired: Option<Settings>,
    active: bool,
    effects: Option<Settings>,
    previous: [(bool, f32, f32, f32); 2],
    silence: [u64; 2],
    rumbling: bool,
}

impl Input {
    pub fn open(device: &mut Device, sensors: bool) -> Option<Self> {
        if !supported(device) {
            return None;
        }
        let (session, first) = Session::open(&device.path, device.product)?;
        device.gyro = true;
        device.accelerometer = true;
        device.touchpads = 2;
        device.rumble = true;
        device.lightbar = false;
        device.buttons = BUTTONS
            .iter()
            .filter(|name| !matches!(**name, "misc5" | "misc6"))
            .map(|s| s.to_string())
            .collect();
        Some(Self {
            session,
            decoder: Decoder {
                last: Some(first),
                ..Default::default()
            },
            sensors,
            desired: None,
            active: false,
            effects: None,
            previous: Default::default(),
            silence: [0; 2],
            rumbling: false,
        })
    }
    pub fn connected(&self) -> bool {
        self.session.connected()
    }
    pub fn snapshot(&self) -> VecDeque<RawEvent> {
        let mut out = VecDeque::new();
        if let Some(frame) = self.decoder.last {
            Decoder::default().push(frame, false, &mut out);
        }
        out
    }
    pub fn configure(&mut self, settings: Option<Settings>, emit: bool) {
        self.stop();
        let mut settings = settings;
        if let Some(s) = &mut settings {
            for i in 0..2 {
                if s.modes[i] == crate::touchpad::steam::Mode::Off {
                    s.click[i] = false;
                    s.motion[i] = false;
                    s.force[i] = 0.;
                }
            }
        }
        self.session
            .set_click_force(settings.as_ref().map_or([0.; 2], |s| s.force));
        self.desired = settings.filter(|s| emit && s.feedback());
    }
    pub fn set_active(&mut self, active: bool) {
        if self.active == active {
            return;
        }
        if !active {
            self.stop();
            return;
        }
        self.active = true;
        self.effects = self.desired.clone();
        if let Some(s) = &self.effects {
            self.session.enable_feedback(true);
            for i in 0..2 {
                use flexinput_core::automap::{PAD_CLICK_ON, PAD_CLICK_ON_RELEASE, PAD_CLICK_PINS};
                let mode = if s.click[i] {
                    PAD_CLICK_ON | PAD_CLICK_ON_RELEASE
                } else {
                    0
                };
                self.session.set(PAD_CLICK_PINS[i][0], f32::from(mode));
                self.session.set(PAD_CLICK_PINS[i][1], -8.);
                let edges = trigger_click_edges(s.trigger_click);
                for (pins, value) in [
                    (["trig_click_l", "trig_click_r"], edges.press),
                    (["trig_top_l", "trig_top_r"], edges.again),
                    (["trig_rearm_l", "trig_rearm_r"], edges.release),
                    (["trig_rest_l", "trig_rest_r"], edges.rest),
                ] {
                    self.session.set(pins[i], value);
                }
                self.session.set(
                    ["tp_l_freq", "tp_r_freq"][i],
                    flexinput_core::automap::PitchScale::Wide.value(160.),
                );
            }
        }
    }
    pub fn rumble(&mut self, levels: [f32; 2]) {
        if !self.active || !self.rumbling && levels == [0.; 2] {
            return;
        }
        self.session.enable_feedback(true);
        let hd = self.effects.as_ref().is_some_and(|s| s.hd);
        for (i, value) in levels.into_iter().enumerate() {
            if hd {
                let hz = [95., 190.][i];
                self.session.set(
                    ["grip_l_freq", "grip_r_freq"][i],
                    flexinput_core::automap::PitchScale::Wide.value(hz),
                );
                self.session
                    .set(["grip_l_amp", "grip_r_amp"][i], value.clamp(0., 1.));
            } else {
                self.session
                    .set(["rumble_strong", "rumble_weak"][i], value.clamp(0., 1.));
            }
        }
        self.rumbling = levels != [0.; 2];
    }
    pub fn stop(&mut self) {
        self.rumble([0.; 2]);
        self.active = false;
        self.effects = None;
        self.session.enable_feedback(false);
        self.silence = [0; 2];
        self.previous = Default::default();
    }
    pub fn poll(&mut self, out: &mut VecDeque<RawEvent>) {
        for _ in 0..512 {
            let Some(frame) = self.session.next_frame() else {
                break;
            };
            self.decoder.push(frame, self.sensors, out);
            if let Some(s) = &self.effects {
                let axes = frame.axes();
                let buttons = frame.buttons();
                self.session
                    .clicks([axes[4], axes[5]], [buttons[20], buttons[21]]);
                let pads = frame.pads();
                for (i, &(active, x, y, force)) in pads.iter().enumerate() {
                    if !s.motion[i] {
                        continue;
                    }
                    let (was, ox, oy, _) = self.previous[i];
                    if active && was && (x - ox).hypot(y - oy) >= 0.055 {
                        self.silence[i] = frame.host_ns + 8_000_000;
                        self.session
                            .set(["tp_l_amp", "tp_r_amp"][i], 0.16 + force * 0.25);
                    } else if active && was {
                        continue;
                    }
                    self.previous[i] = pads[i];
                }
            }
        }
        if self.silence != [0; 2] {
            let now = super::Sdl::now_ns();
            for i in 0..2 {
                if self.silence[i] != 0 && now >= self.silence[i] {
                    self.silence[i] = 0;
                    self.session.set(["tp_l_amp", "tp_r_amp"][i], 0.);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(id: u8, tick: u32, bits: u32, host_ns: u64) -> Frame {
        let mut report = [0u8; 46];
        report[0] = id;
        report[2..6].copy_from_slice(&bits.to_le_bytes());
        if id == 0x47 {
            report[32..34].copy_from_slice(&(tick as u16).to_le_bytes());
        } else {
            report[30..34].copy_from_slice(&tick.to_le_bytes());
        }
        report[34..36].copy_from_slice(&16384i16.to_le_bytes());
        report[40..42].copy_from_slice(&16384i16.to_le_bytes());
        Frame::decode(&report, host_ns).unwrap()
    }

    #[test]
    fn usb_ble_and_stamped_preserve_edges_clocks_and_units() {
        for (id, last, next) in [
            (0x42, u32::MAX - 32, 3999),
            (0x45, 700, 4732),
            (0x47, 65530, 120),
        ] {
            let mut state = Decoder::default();
            let mut events = VecDeque::new();
            for (tick, buttons, host) in [(last, 0, 11), (last, 0x28000001, 13), (next, 0, 18)] {
                state.push(frame(id, tick, buttons, host), true, &mut events);
            }
            let edges = events
                .iter()
                .filter_map(|e| match e {
                    RawEvent::Button { index, time, down } if time.host_ns > 11 => {
                        Some((*index, *down, time.host_ns))
                    }
                    _ => None,
                })
                .collect::<Vec<_>>();
            assert_eq!(
                edges,
                [
                    (0, true, 13),
                    (22, true, 13),
                    (28, true, 13),
                    (0, false, 18),
                    (22, false, 18),
                    (28, false, 18)
                ]
            );
            let gyro = events
                .iter()
                .filter_map(|e| match e {
                    RawEvent::Gyro { time, value } => {
                        assert!((value[0].to_degrees() - 1000.).abs() < 0.01);
                        Some(time)
                    }
                    _ => None,
                })
                .collect::<Vec<_>>();
            assert_eq!(gyro.len(), 2);
            assert_eq!(gyro[1].sensor_ns - gyro[0].sensor_ns, 4_032_000);
            assert_eq!((gyro[0].host_ns, gyro[1].host_ns), (11, 18));
            assert_eq!(events.iter().filter(|e|matches!(e,RawEvent::Accel{value,..} if (value[0]-9.80665).abs()<0.00001)).count(),2);
        }
    }

    #[test]
    fn trigger_feedback_rearms_and_leaves_digital_switches_independent() {
        let mut crossing = flexinput_core::automap::TriggerCrossing::default();
        for enabled in [true, false] {
            let edges = trigger_click_edges(enabled);
            let changes: Vec<_> = [0., 0.95, 0.89, 0.98, 0., 1., 0.]
                .into_iter()
                .filter_map(|v| crossing.step(&edges, v, 0.004, 0.))
                .collect();
            if enabled {
                assert_eq!(changes, [true, false, true, false]);
            } else {
                assert!(changes.is_empty());
            }
            assert_eq!(
                &frame(0x42, 10, 0x0880_0000, 1).buttons()[22..24],
                &[true, true]
            );
        }
    }

    #[test]
    fn full_pull_reaches_both_endpoints_without_changing_sticks() {
        for report_id in [0x42, 0x45, 0x47] {
            let mut report = [0u8; 46];
            report[0] = report_id;
            let mut decoder = Decoder::default();
            let mut events = VecDeque::new();
            for (time, raw, expected) in [(1, 32766i16, 32765), (2, 32767, 32767), (3, 0, 0)] {
                for offset in [6, 8] {
                    report[offset..offset + 2].copy_from_slice(&raw.to_le_bytes());
                }
                report[10..12].copy_from_slice(&32766i16.to_le_bytes());
                decoder.push(Frame::decode(&report, time).unwrap(), false, &mut events);
                for axis in [4, 5] {
                    assert!(events.iter().any(|event| matches!(event,
                        RawEvent::Axis {index, value, ..} if *index == axis && *value == expected)));
                }
                if time == 1 {
                    assert!(events.iter().any(|event| matches!(event,
                        RawEvent::Axis { index: 0, value: 32766, .. })));
                }
                events.clear();
            }
        }
    }

    #[test]
    fn independent_caps_trigger_clicks_and_pad_pressure() {
        assert!(Frame::decode(&[0x42; 45], 1).is_none());
        assert!(Frame::decode(&[0x44; 64], 1).is_none());
        let mut report = [0u8; 46];
        report[0] = 0x42;
        report[2..6].copy_from_slice(&0x33f00190u32.to_le_bytes());
        report[18..20].copy_from_slice(&16384i16.to_le_bytes());
        report[22..24].copy_from_slice(&8192u16.to_le_bytes());
        report[28..30].copy_from_slice(&24576u16.to_le_bytes());
        let sample = Frame::decode(&report, 20).unwrap();
        assert_eq!(
            sample.pads(),
            [(true, 0.75, 0.5, 0.25), (true, 0.5, 0.5, 0.75)]
        );
        assert_eq!(&sample.buttons()[26..], &[true; 4]);
        assert_eq!(&sample.buttons()[20..24], &[false, true, false, true]);
        let mut d = Decoder::default();
        let mut q = VecDeque::new();
        d.push(sample, false, &mut q);
        q.clear();
        report[22..24].copy_from_slice(&16384u16.to_le_bytes());
        d.push(Frame::decode(&report, 21).unwrap(), false, &mut q);
        assert!(matches!(
            q.pop_front(),
            Some(RawEvent::Touch {
                pad: 0,
                pressure: 0.5,
                ..
            })
        ));
        assert!(q.is_empty());
    }
}
