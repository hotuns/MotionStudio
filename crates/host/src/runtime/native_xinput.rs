//! XInputGetState has no FIFO, sensor clock or stable device ID. Keep the
//! selected SDL device as the authority for those and for all digital edges.
//! Native stick samples can arrive between SDL axis changes. Never synthesize
//! a release from a read failure or pick a controller by arrival order.
use motion_core::{
    engine::InputEvent,
    sdl::{ControllerKind, Device, InputOrigin, NativeXInput},
    timing::SampleTime,
};

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Read {
    pub slot: Option<u32>,
    pub changed: bool,
    pub axes: u64,
    pub fallback: bool,
    pub us: u64,
}

#[derive(Default)]
pub(super) struct XInput {
    active: bool,
    explicit: Option<u32>,
    selected: Option<u32>,
    candidate: Option<(u32, [i16; 4])>,
    buttons: u16,
    axes: [i16; 6],
    reported: [i16; 4],
    last: Option<NativeXInput>,
    disagreement: Option<u64>,
}

fn slot_path(path: &str) -> Option<u32> {
    let (prefix, index) = path.split_once('#')?;
    prefix.eq_ignore_ascii_case("xinput").then_some(())?;
    index.parse::<u32>().ok().filter(|i| *i < 4)
}

fn sticks(sample: NativeXInput) -> [i16; 4] {
    let [lx, ly, rx, ry] = sample.sticks;
    // SDL uses the opposite Y sign. Keep the complete negative i16 range.
    [lx, !ly, rx, !ry]
}

impl XInput {
    pub fn select(device: &Device) -> Self {
        let explicit = slot_path(&device.path);
        let active = cfg!(windows)
            && device.gamepad
            && device.origin != InputOrigin::Virtual
            && !device.gyro
            && !device.accelerometer
            && device.touchpads == 0
            && !device.name.to_ascii_lowercase().contains("hidmaestro")
            && (explicit.is_some()
                || ControllerKind::detect(&device.name, Some(device.vendor), Some(device.product))
                    == ControllerKind::XInput);
        if active {
            NativeXInput::connected();
        }
        Self {
            active,
            explicit,
            ..Self::default()
        }
    }

    pub fn seed(&mut self, events: &[InputEvent]) {
        *self = Self {
            active: self.active,
            explicit: self.explicit,
            ..Self::default()
        };
        self.observe(events);
    }

    fn observe(&mut self, events: &[InputEvent]) {
        // SDL Gamepad indices translated to the provider's wButtons layout.
        const MASKS: [u16; 15] = [
            4096, 8192, 16384, 32768, 32, 0, 16, 64, 128, 256, 512, 1, 2, 4, 8,
        ];
        for event in events {
            match *event {
                InputEvent::Button {
                    index: i @ 0..=14,
                    down,
                    ..
                } => {
                    let mask = MASKS[i as usize];
                    if down {
                        self.buttons |= mask
                    } else {
                        self.buttons &= !mask
                    }
                }
                InputEvent::Axis {
                    index: i @ 0..=5,
                    value,
                    ..
                } => {
                    self.axes[i as usize] = value;
                    if i < 4 {
                        self.reported[i as usize] = value;
                    }
                }
                _ => {}
            }
        }
    }

    fn agrees(&self, sample: NativeXInput) -> bool {
        self.buttons == sample.buttons & 0xf3ff
            && sticks(sample)
                .iter()
                .zip(self.axes)
                .all(|(&a, b)| a.abs_diff(b) <= 2)
            && sample
                .triggers
                .iter()
                .zip(&self.axes[4..])
                .all(|(&a, &b)| (i32::from(a) * 32767 / 255 - i32::from(b)).abs() <= 130)
    }

    fn identify(
        &mut self,
        read: &mut impl FnMut(u32) -> Option<NativeXInput>,
    ) -> Option<(u32, NativeXInput)> {
        if let Some(slot) = self.selected.or(self.explicit) {
            return Some((slot, read(slot)?));
        }
        // A neutral controller or one mirrored by our output isn't unique.
        // Require two distinct stick positions on the same unique slot.
        if self.axes[..4].iter().all(|v| v.unsigned_abs() < 2048) {
            return None;
        }
        let mut matching =
            (0..4).filter_map(|i| read(i).filter(|s| self.agrees(*s)).map(|s| (i, s)));
        let (slot, sample) = matching.next()?;
        if matching.next().is_some() {
            self.candidate = None;
            return None;
        }
        let prior = self.candidate.replace((slot, sample.sticks));
        prior
            .filter(|(i, v)| *i == slot && *v != sample.sticks)
            .map(|_| (slot, sample))
    }

    pub fn poll(&mut self, events: &mut super::capture::Samples, now: impl Fn() -> u64) -> Read {
        if !self.active {
            return Read::default();
        }
        let result = self.sample(events, now, NativeXInput::read);
        if result.fallback {
            NativeXInput::connected();
        }
        result
    }

    fn sample(
        &mut self,
        events: &mut super::capture::Samples,
        now: impl Fn() -> u64,
        mut read: impl FnMut(u32) -> Option<NativeXInput>,
    ) -> Read {
        let previous = self.reported;
        self.observe(events);
        // An unchanged SDL position cannot provide the second independent
        // match needed to bind a slot. Once bound, still read every native poll.
        if self.selected.is_none() && self.explicit.is_none() && previous == self.reported {
            return Read::default();
        }
        let start = now();
        let sample = self.identify(&mut read);
        let time = SampleTime {
            host_ns: now(),
            sensor_ns: 0,
        };
        let mut result = Read {
            us: time.host_ns.saturating_sub(start) / 1000,
            ..Read::default()
        };
        let mut next = self.reported;
        if let Some((slot, state)) = sample {
            let native = sticks(state);
            let agreed = self.agrees(state);
            let tracking = self.selected == Some(slot)
                && self.buttons == state.buttons & 0xf3ff
                && native.iter().zip(self.axes).all(|(&a, b)| {
                    NativeXInput::sign_ok(f32::from(b) / 32767.0, a) && a.abs_diff(b) < 8192
                });
            // The two APIs can straddle a USB report. Do not follow a slot
            // that diverges from the selected physical device across polls.
            if agreed || tracking {
                self.disagreement = None;
            }
            let valid = agreed
                || tracking
                || (self.selected == Some(slot)
                    && time
                        .host_ns
                        .saturating_sub(*self.disagreement.get_or_insert(time.host_ns))
                        < 4_000_000);
            if valid {
                self.selected = Some(slot);
                result.slot = Some(slot);
                result.changed = self.last.is_none_or(|s| s.packet != state.packet);
                if agreed || tracking {
                    // Anchor equivalent axes to their SDL times, using the
                    // raw native positions. Leave all intervening FIFO edges
                    // intact. Only a genuinely newer packet can extend it.
                    let mut seen = [false; 4];
                    for event in events.iter_mut().rev() {
                        if let InputEvent::Axis {
                            index: i @ 0..=3,
                            value,
                            ..
                        } = event
                        {
                            let i = *i as usize;
                            if !seen[i] && value.abs_diff(native[i]) <= 1 {
                                *value = native[i];
                                next[i] = native[i];
                                self.reported[i] = native[i];
                                result.axes += 1;
                            }
                            seen[i] = true;
                        }
                    }
                    if result.changed {
                        for axis in 0..4 {
                            // When SDL already moved to a different sample,
                            // never drag it back to a lagging virtual slot.
                            if !seen[axis]
                                && self
                                    .last
                                    .is_some_and(|s| s.sticks[axis] != state.sticks[axis])
                                && native[axis] != previous[axis]
                            {
                                next[axis] = native[axis];
                                result.axes += 1;
                            }
                        }
                    }
                    self.last = Some(state);
                }
            }
        }
        if result.slot.is_none() && self.selected.take().is_some() {
            result.fallback = true;
            next.copy_from_slice(&self.axes[..4]);
            self.candidate = None;
            self.last = None;
            self.disagreement = None;
        }
        for (index, value) in next.into_iter().enumerate() {
            if value != self.reported[index] {
                events.push(InputEvent::Axis {
                    time,
                    index: index as u8,
                    value,
                });
            }
        }
        self.reported = next;
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::capture::Samples;

    fn axis(value: i16) -> InputEvent {
        InputEvent::Axis {
            time: SampleTime {
                host_ns: 20,
                sensor_ns: 0,
            },
            index: 2,
            value,
        }
    }
    fn packet(rx: i16, packet: u32) -> NativeXInput {
        NativeXInput {
            packet,
            sticks: [0, -1, rx, -1],
            ..Default::default()
        }
    }

    #[test]
    fn no_first_slot_fallback_or_virtual_mirror_binding() {
        let mut source = XInput::default();
        for x in [0, 12400, 20500] {
            let mut events = Samples::from_iter([axis(x)]);
            let r = source.sample(&mut events, || 30, |i| (i < 2).then(|| packet(x, i)));
            assert_eq!(r.slot, None);
            assert_eq!(events.len(), 1);
        }
        for (x, slot) in [(17200, None), (18900, Some(2))] {
            let mut events = Samples::from_iter([axis(x)]);
            let r = source.sample(&mut events, || 40, |i| (i == 2).then(|| packet(x, 1)));
            assert_eq!(r.slot, slot);
            assert!(matches!(events[0], InputEvent::Axis {time, ..} if time.host_ns == 20));
        }
    }

    #[test]
    fn new_native_packet_extends_fifo_without_synthesizing_release() {
        let mut source = XInput {
            explicit: Some(1),
            ..Default::default()
        };
        let mut seed = Samples::from_iter([axis(12000)]);
        source.sample(&mut seed, || 30, |_| Some(packet(12000, u32::MAX)));
        let button = |down| InputEvent::Button {
            time: SampleTime {
                host_ns: 40,
                sensor_ns: 0,
            },
            index: 1,
            down,
        };
        let mut events = Samples::from_iter([button(true), button(false)]);
        let r = source.sample(&mut events, || 50, |_| Some(packet(13000, 0)));
        assert!(r.changed);
        assert!(matches!(
            events.as_slice(),
            [
                InputEvent::Button { down: true, .. },
                InputEvent::Button { down: false, .. },
                InputEvent::Axis {
                    index: 2,
                    value: 13000,
                    time: SampleTime {
                        host_ns: 50,
                        sensor_ns: 0
                    }
                }
            ]
        ));
        let mut same = Samples::new();
        source.sample(&mut same, || 55, |_| Some(packet(13000, 0)));
        assert!(same.is_empty());
        let r = source.sample(&mut same, || 60, |_| None);
        assert!(r.fallback);
        assert!(matches!(
            same.as_slice(),
            [InputEvent::Axis {
                index: 2,
                value: 12000,
                ..
            }]
        ));
    }
}
