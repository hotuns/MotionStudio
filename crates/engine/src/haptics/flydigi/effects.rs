//! Semantic adapter for the two effect blocks from FlexInput's composite sink.
use super::{Effect, Mode};
use crate::adaptive::Updates;
use std::time::Instant;

#[derive(Default)]
pub(super) struct GameEffects {
    commands: Updates,
    since: [Option<Instant>; 2],
    released: [bool; 2],
}
impl GameEffects {
    pub fn render(
        &mut self,
        pair: [Effect; 2],
        axes: [f32; 2],
        incoming: Updates,
        coils: bool,
    ) -> [Effect; 2] {
        let now = Instant::now();
        std::array::from_fn(|side| {
            let mut effect = pair[side];
            let x = if axes[side].is_finite() {
                (axes[side].clamp(0., 1.) * 100.).round() as u8
            } else {
                0
            };
            // FlexInput stores RT then LT, unlike the Studio editor and the HID writer.
            if let Some(raw) = incoming[1 - side] {
                if self.commands[side] != Some(raw) {
                    self.commands[side] = Some(raw);
                    self.since[side] = Some(now);
                    self.released[side] = false;
                }
            }
            if effect.mode == Mode::Game {
                let Some(raw) = self.commands[side] else {
                    return Effect::default();
                };
                let elapsed =
                    self.since[side].map_or(0, |t| now.duration_since(t).as_millis() as u64);
                effect = decode(raw, x, elapsed);
                effect.snap =
                    ((effect.snap as u16 * pair[side].strength as u16 + 50) / 100).max(1) as u8;
                effect.strength =
                    ((effect.strength as u16 * pair[side].strength as u16 + 50) / 100).max(1) as u8;
            }
            match effect.mode {
                Mode::Break if coils => {
                    effect.mode = Mode::Pulse;
                    effect.start = effect.end();
                }
                Mode::Progressive | Mode::Bow => {
                    let end = effect.end();
                    let bow = effect.mode == Mode::Bow;
                    if x.saturating_add(3) < end {
                        self.released[side] = false;
                    }
                    if bow && (x >= end || self.released[side]) {
                        self.released[side] = true;
                        if coils {
                            return Effect {
                                mode: Mode::Pulse,
                                start: end,
                                strength: effect.snap,
                                ..Default::default()
                            };
                        }
                        return Effect::default();
                    }
                    let span = end.saturating_sub(effect.start).max(1);
                    let step =
                        (x.saturating_sub(effect.start).min(span) as u16 * 10 / span as u16).max(1);
                    effect.strength = ((effect.strength as u16 * step + 5) / 10).max(1) as u8;
                    effect.mode = if coils {
                        Mode::Vibration
                    } else if bow {
                        Mode::Break
                    } else {
                        Mode::Resistance
                    };
                    if bow && !coils {
                        effect.strength = effect.strength.saturating_add(effect.snap / 5).min(100);
                    }
                }
                Mode::Resistance if coils => {
                    effect.mode = Mode::Vibration;
                    effect.frequency = 90;
                }
                _ => {}
            }
            effect
        })
    }
}

fn decode(raw: [u8; 11], travel: u8, elapsed: u64) -> Effect {
    let off = Effect::default();
    let mut e = Effect {
        strength: 100,
        frequency: 110,
        ..off
    };
    // Legacy continuous, section and vibrating effects use byte-scale positions.
    let percent = |v: u8| ((v as u16 * 100 + 127) / 255) as u8;
    match raw[0] {
        0x11 | 0x12 => {
            let section = raw[0] == 0x12;
            let level = raw[if section { 3 } else { 2 }];
            if !(1..=10).contains(&level) || (section && raw[2] <= raw[1]) {
                return off;
            }
            e.start = percent(raw[1]).min(90);
            e.strength = level * 10;
            if section {
                e.end = percent(raw[2]).max(e.start + 1);
                e.mode = Mode::Break;
            } else {
                e.mode = Mode::Resistance;
            }
            return e;
        }
        1 | 2 if raw[2] != 0 => {
            e.start = percent(raw[1]).min(90);
            e.mode = if raw[0] == 1 {
                Mode::Resistance
            } else {
                Mode::Break
            };
            if raw[0] == 2 {
                if raw[2] <= raw[1] || raw[3] == 0 {
                    return off;
                }
                e.end = percent(raw[2]).max(e.start + 1);
            }
            e.strength = percent(if raw[0] == 1 { raw[2] } else { raw[3] }).max(1);
            return e;
        }
        6 if raw[1] > 0 && raw[2] > 0 => {
            return Effect {
                mode: Mode::Vibration,
                start: percent(raw[3]).min(90),
                frequency: raw[1],
                strength: percent(raw[2]).max(1),
                ..e
            }
        }
        0x21 | 0x22 | 0x23 | 0x25 | 0x26 | 0x27 => {}
        _ => return off,
    }
    let mask = u16::from_le_bytes([raw[1], raw[2]]);
    if mask == 0 || mask > 1023 {
        return off;
    }
    let first = mask.trailing_zeros() as u8;
    let last = 15 - mask.leading_zeros() as u8;
    e.start = first * 10;
    e.end = (last * 10).max(e.start + 1);
    let strength = |bits: u8| (((bits & 7) as u16 + 1) * 100 / 8) as u8;
    e.strength = strength(raw[3]);
    e.mode = match raw[0] {
        0x21 | 0x26 => {
            let zone = (travel / 10).clamp(first, 9);
            if mask & (1 << zone) == 0 {
                return off;
            }
            let values = u32::from_le_bytes([raw[3], raw[4], raw[5], raw[6]]);
            e.strength = strength((values >> (zone * 3)) as u8);
            if raw[0] == 0x21 {
                Mode::Resistance
            } else {
                if raw[9] == 0 {
                    return off;
                }
                e.frequency = raw[9];
                Mode::Vibration
            }
        }
        0x22 => {
            e.snap = strength(raw[3] >> 3);
            Mode::Bow
        }
        0x25 => Mode::Break,
        0x23 | 0x27 if raw[4] > 0 && travel >= e.start && travel <= e.end => {
            if raw[0] == 0x23 {
                let beat = ((elapsed * raw[4] as u64 * 8 / 1000) % 8) as u8;
                if beat != raw[3] & 7 && beat != (raw[3] >> 3) & 7 {
                    return off;
                }
                e.strength = 75;
                e.frequency = 105;
            } else {
                if elapsed / (u64::from(raw[5]).max(1) * 10) % 2 == 1 {
                    e.strength = strength(raw[3] >> 3);
                }
                e.frequency = raw[4];
            }
            Mode::Vibration
        }
        _ => return off,
    };
    e
}
