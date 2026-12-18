//! Flydigi volatile feedback. All raw traffic stays on the existing haptic worker.
use super::{protocol, transport::Transport};
use crate::adaptive::SyncPoint;
mod effects;
use anyhow::{bail, ensure, Result};
use effects::GameEffects;
use serde::{Deserialize, Serialize};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Off,
    Resistance,
    Break,
    Lock,
    Game,
    Progressive,
    Bow,
    Vibration,
    Pulse,
    Buzz,
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Effect {
    pub mode: Mode,
    pub start: u8,
    pub strength: u8,
    #[serde(default)]
    pub end: u8,
    #[serde(default)]
    pub sync: SyncPoint,
    #[serde(default = "default_hz")]
    pub frequency: u8,
    #[serde(default = "default_snap")]
    pub snap: u8,
}
fn default_hz() -> u8 {
    20
}
fn default_snap() -> u8 {
    50
}
impl Effect {
    fn end(self) -> u8 {
        if self.end == 0 {
            self.start.saturating_add(20).min(100)
        } else {
            self.end
        }
    }
    fn synced(mut self, min: f32, max: f32, soft: f32, full: bool) -> Self {
        let span = matches!(self.mode, Mode::Break | Mode::Bow | Mode::Progressive);
        let point = |x: f32| (x * 100.).round().clamp(0., 100.) as u8;
        if matches!(self.sync, SyncPoint::Soft | SyncPoint::Both) && soft >= 0. {
            self.start =
                point(min + (max - min) * soft.max(flexinput_engine::eval::JSM_TRIGGER_REST))
                    .min(90);
        }
        if matches!(self.sync, SyncPoint::Full | SyncPoint::Both) && full {
            if span {
                self.end = point(max).max(1);
                self.start = self.start.min(self.end - 1);
            } else {
                self.start = point(max).min(90);
            }
        }
        if span {
            self.end = self.end().max(self.start + 1);
        }
        self.sync = SyncPoint::Manual;
        self
    }
}
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "model", rename_all = "snake_case", deny_unknown_fields)]
pub enum Config {
    #[default]
    Off,
    Apex4 {
        triggers: [Effect; 2],
    },
    Apex5 {
        triggers: [Effect; 2],
    },
    Apex6 {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mix: Option<CoilMix>,
        triggers: [Effect; 2],
    },
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CoilMix {
    pub enhance: bool,
    pub low_hz: u16,
    pub high_hz: u16,
    pub impact: u8,
    pub triggers: u8,
}
impl Config {
    pub fn mix(self) -> Option<CoilMix> {
        if let Self::Apex6 { mix, .. } = self {
            mix
        } else {
            None
        }
    }
    pub fn force_pad(self) -> bool {
        matches!(self, Self::Apex4 { .. } | Self::Apex5 { .. })
    }
    pub fn is_off(&self) -> bool {
        matches!(self, Self::Off)
    }
    pub fn enabled(&self) -> bool {
        self.mix().is_some() || self.effects().iter().any(|e| e.mode != Mode::Off)
    }
    fn effects(&self) -> [Effect; 2] {
        match self {
            Self::Off => Default::default(),
            Self::Apex4 { triggers } | Self::Apex5 { triggers } | Self::Apex6 { triggers, .. } => {
                *triggers
            }
        }
    }
    pub fn resolved(mut self, p: &crate::profile::Profile) -> Self {
        use flexinput_engine::eval::JsmTriggerMode::NoFull;
        // A previously attached virtual pad can outlive a keyboard-only profile.
        if p.virtual_gamepad != crate::profile::GamepadTarget::DualSense {
            if let Self::Apex4 { triggers }
            | Self::Apex5 { triggers }
            | Self::Apex6 { triggers, .. } = &mut self
            {
                for e in triggers {
                    if e.mode == Mode::Game {
                        *e = Effect::default();
                    }
                }
            }
        }
        let stages = &p.trigger_stages;
        let input = &p.input;
        if let Self::Apex4 { triggers } | Self::Apex5 { triggers } = &mut self {
            let [l, r] = stages.thresholds();
            triggers[0] = triggers[0].synced(
                input.ltrig_min,
                input.ltrig_max,
                l,
                !matches!(stages.left_mode, NoFull),
            );
            triggers[1] = triggers[1].synced(
                input.rtrig_min,
                input.rtrig_max,
                r,
                !matches!(stages.right_mode, NoFull),
            );
        }
        self
    }
    pub fn validate(&self) -> Result<()> {
        if let Some(m) = self.mix() {
            ensure!(
                (40..=150).contains(&m.low_hz)
                    && (151..=300).contains(&m.high_hz)
                    && m.impact <= 100
                    && m.triggers <= 100,
                "Invalid APEX 6 Pro mixer settings"
            );
        }
        for e in self.effects() {
            ensure!(
                e.start <= 90
                    && e.end <= 100
                    && e.snap <= 100
                    && (e.mode != Mode::Vibration || e.frequency > 0)
                    && (!matches!(e.mode, Mode::Bow | Mode::Progressive | Mode::Break)
                        || e.end == 0
                        || e.end > e.start)
                    && e.strength <= 100
                    && (e.mode == Mode::Off || e.strength > 0),
                "Invalid Flydigi effect level"
            );
            ensure!(
                match e.mode {
                    Mode::Off | Mode::Game => true,
                    Mode::Pulse | Mode::Buzz => matches!(self, Self::Apex6 { .. }),
                    _ => self.force_pad(),
                },
                "Effect unsupported on this Flydigi model"
            );
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Motor {
    LeftGrip,
    RightGrip,
    LeftTrigger,
    RightTrigger,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Preview {
    Detect,
    Force {
        #[serde(default)]
        apex4: bool,
        triggers: [Effect; 2],
    },
    Test {
        motor: Motor,
    },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    pub session: u64,
    pub model: Option<String>,
    pub error: Option<String>,
    pub active: bool,
    pub completed: bool,
}

// V2 has a numbered, 32 byte HID report (including the report ID). V3 uses
// a 32-byte payload. Never infer the hardware model from a shared receiver PID.
pub(super) fn is_v2(io: &dyn Transport) -> bool {
    let l = io.layout();
    l.output_id == 3 && l.input_ids.contains(&4)
}
pub(super) fn is_v1(io: &dyn Transport) -> bool {
    let layout = io.layout();
    layout.output_id == 5
        && layout.input_ids.contains(&4)
        && matches!(layout.output_size, 31 | 63 | 32 | 64)
}
fn identify_force(io: &mut dyn Transport, cancel: &AtomicBool) -> Result<[u8; 2]> {
    if !is_v1(io) {
        return identify5(io, cancel);
    }
    // The transport strips report ID 4. GetInfo is echoed at raw offset 15.
    for _ in 0..128 {
        if io.read(0)?.is_empty() {
            break;
        }
    }
    let mut request = [0; 32];
    request[0] = 0xec;
    io.write(&request)?;
    let end = Instant::now() + Duration::from_millis(750);
    while Instant::now() < end && !cancel.load(Ordering::Acquire) {
        let data = io.read(5)?;
        if data.len() < 31 || data[14] != 0xec {
            continue;
        }
        ensure!(
            matches!(data[2], 84 | 86 | 87 | 92 | 93 | 102..=104) && matches!(data[12], 1 | 2),
            "Unsupported APEX 4 model or transport"
        );
        return Ok([data[2], data[12]]);
    }
    bail!("APEX 4 identification timed out. Check DInput and USB or receiver connection")
}
fn identify5(io: &mut dyn Transport, cancel: &AtomicBool) -> Result<[u8; 2]> {
    ensure!(is_v2(io), "APEX 5 vendor interface required");
    for _ in 0..128 {
        if io.read(0)?.is_empty() {
            break;
        }
    }
    let mut query = [0u8; 32];
    query[..5].copy_from_slice(&[0x5a, 0xa5, 1, 2, 3]);
    io.write(&query)?;
    let until = Instant::now() + Duration::from_millis(600);
    while Instant::now() < until && !cancel.load(Ordering::Acquire) {
        let reply = io.read(5)?;
        if !reply.starts_with(&[0x5a, 0xa5, 1]) {
            continue;
        }
        ensure!(
            reply.len() >= 13
                && matches!(reply[5], 128 | 129 | 133..=136)
                && matches!(reply[6], 1 | 2),
            "Unsupported APEX 5 model or transport"
        );
        return Ok([reply[5], reply[6]]);
    }
    bail!("APEX 5 identity query timed out")
}
// Volatile FORCEADAPT only. Keep firmware input remapping disabled, including
// for the short travel preset. MS owns the analog input curve.
fn force(side: usize, e: Effect) -> [u8; 32] {
    let mut packet = [0u8; 32];
    let start = (u16::from(e.start) * 192 / 100) as u8;
    // FORCEADAPT uses 192 units of travel. The break width and force are
    // separate fields. Keep 255 exclusively for the lock command.
    let level = ((u16::from(e.strength.min(100)) * 64 + 50) / 100).max(1) as u8;
    let length = ((u16::from(e.end()) * 192 / 100) as u8)
        .saturating_sub(start)
        .max(1);
    let (size, mode, params) = match e.mode {
        Mode::Resistance => (6, 1, [start, level, 0, 0, 0]),
        Mode::Break => (8, 3, [start, length, level, 0, 0]),
        Mode::Vibration => (8, 2, [start, 1, level, e.frequency.max(1), 0]),
        Mode::Lock => (6, 4, [start, 255, 0, 0, 0]),
        _ => (3, 0, [0; 5]),
    };
    packet[..7].copy_from_slice(&[0x5a, 0xa5, 0x51, size, 1, side as u8 + 1, mode]);
    packet[7..12].copy_from_slice(&params);
    packet
}
struct ForcePad {
    io: Box<dyn Transport>,
    identity: [u8; 2],
    current: [Effect; 2],
    rumble: [u8; 2],
}
impl ForcePad {
    fn send(&mut self, side: usize, e: Effect) -> Result<()> {
        let mut packet = force(side, e);
        if is_v1(&*self.io) {
            // Leave the V1 apply flag clear to avoid receiver stalls.
            packet.copy_within(5..12, 3);
            packet[..3].copy_from_slice(&[0xa0, 1, 0]);
            packet[10..].fill(0);
        }
        self.io.write(&packet)
    }
    fn apply(&mut self, effects: [Effect; 2]) -> Result<()> {
        for (side, e) in effects.into_iter().enumerate() {
            if self.current[side] == e
                || (self.current[side].mode == Mode::Off && e.mode == Mode::Off)
            {
                continue;
            }
            if e.mode != Mode::Off {
                self.current[side] = e;
            }
            self.send(side, e)?;
            self.current[side] = e;
        }
        Ok(())
    }
    fn grips(&mut self, levels: [u8; 2]) -> Result<()> {
        if levels == self.rumble {
            return Ok(());
        }
        let [low, high] = levels;
        let mut bytes = [0u8; 32];
        if is_v1(&*self.io) {
            bytes[..3].copy_from_slice(&[0x0f, low, high]);
        } else {
            bytes[..6].copy_from_slice(&[0x5a, 0xa5, 0x12, 6, low, high]);
        }
        if levels != [0; 2] {
            self.rumble = levels;
        }
        self.io.write(&bytes)?;
        self.rumble = levels;
        Ok(())
    }
    fn release(&mut self) -> Result<()> {
        if self.rumble == [0; 2] && self.current.iter().all(|e| e.mode == Mode::Off) {
            return Ok(());
        }
        ensure!(
            identify_force(&mut *self.io, &AtomicBool::new(false))? == self.identity,
            "APEX identity changed"
        );
        let mut error = self.grips([0; 2]).err();
        for side in 0..2 {
            if self.current[side].mode != Mode::Off {
                match self.send(side, Effect::default()) {
                    Ok(()) => self.current[side] = Effect::default(),
                    Err(e) => error = Some(e),
                }
            }
        }
        error.map_or(Ok(()), Err)
    }
}
impl Drop for ForcePad {
    fn drop(&mut self) {
        let _ = self.release();
    }
}
pub(super) fn run_force(
    mut io: Box<dyn Transport>,
    bus: &super::Bus,
    cancel: &AtomicBool,
    detect: bool,
) -> Result<()> {
    let legacy = is_v1(&*io);
    let identity = identify_force(&mut *io, cancel)?;
    bus.inbox.lock().unwrap().status.route = if legacy { "apex4" } else { "apex5" }.into();
    if detect {
        return Ok(());
    }
    let mut pad = ForcePad {
        io,
        identity,
        current: Default::default(),
        rumble: [0; 2],
    };
    let interval = Duration::from_millis(if legacy { 1800 } else { 500 });
    let mut next = Instant::now() + interval;
    let mut effects = GameEffects::default();
    let mut epoch = bus.epoch.load(Ordering::Acquire);
    while !cancel.load(Ordering::Acquire) {
        let (active, config, axes, generation, levels) = {
            let i = bus.inbox.lock().unwrap();
            (
                i.enabled && i.heartbeat.elapsed() < Duration::from_millis(100),
                i.flydigi,
                i.axes,
                bus.epoch.load(Ordering::Acquire),
                i.rumble.map(|v| (v * 255.).round() as u8),
            )
        };
        if active {
            if Instant::now() >= next {
                let reply = identify_force(&mut *pad.io, cancel);
                if cancel.load(Ordering::Acquire) {
                    break;
                }
                ensure!(reply? == identity, "APEX identity changed");
                next = Instant::now() + interval;
                continue;
            }
            ensure!(
                config.force_pad() && matches!(config, Config::Apex4 { .. }) == legacy,
                "APEX model mismatch"
            );
            config.validate()?;
            if generation != epoch {
                effects = GameEffects::default();
                epoch = generation;
            }
            // Consume updates only after a heartbeat probe, never on its skipped tick.
            let game = {
                let mut i = bus.inbox.lock().unwrap();
                if !i.enabled || bus.epoch.load(Ordering::Acquire) != epoch {
                    continue;
                }
                std::mem::take(&mut i.game)
            };
            pad.grips(levels)?;
            pad.apply(effects.render(config.effects(), axes, game, false))?;
        } else {
            effects = GameEffects::default();
            pad.release()?;
        }
        std::thread::sleep(Duration::from_millis(16));
    }
    pad.release()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pattern {
    Click,
    Shot,
    Heavy,
    Double,
    Ramp,
    Latch,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Intensity {
    Low,
    Medium,
    High,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Destination {
    LeftGrip,
    RightGrip,
    Grips,
    LeftTrigger,
    RightTrigger,
    Triggers,
    All,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cue {
    pub strength: Intensity,
    pub pattern: Pattern,
    pub motor: Destination,
}
impl Cue {
    pub fn level(self) -> f32 {
        match self.strength {
            Intensity::Low => 0.18,
            Intensity::Medium => 0.4,
            Intensity::High => 0.7,
        }
    }
    fn mask(self) -> u8 {
        use Destination::*;
        match self.motor {
            LeftGrip => 1,
            RightGrip => 2,
            Grips => 3,
            LeftTrigger => 4,
            RightTrigger => 8,
            Triggers => 12,
            All => 15,
        }
    }
    fn sample(self, n: usize) -> Option<f32> {
        let (hz, age, length) = match self.pattern {
            Pattern::Click => (205., n, 30),
            Pattern::Shot => (125., n, 70),
            Pattern::Heavy => (65., n, 145),
            Pattern::Double if n >= 92 => (170., n - 92, 42),
            Pattern::Double if n >= 42 => return Some(0.),
            Pattern::Double => (170., n, 42),
            Pattern::Ramp => (95., n, 210),
            Pattern::Latch if n >= 42 => (105., n - 42, 35),
            Pattern::Latch => (195., n, 42),
        };
        if age >= length {
            return None;
        }
        let t = age as f32 / length as f32;
        let envelope = if self.pattern == Pattern::Ramp {
            t.min((1. - t) * 8.)
        } else {
            1. - t
        };
        Some(self.level() * envelope * (std::f32::consts::TAU * age as f32 * hz / 1000.).sin())
    }
}
#[derive(Default)]
pub(super) struct Coils {
    game: GameEffects,
    updates: crate::adaptive::Updates,
    voices: [Option<(Cue, usize, f32)>; 4],
    phase: [f32; 2],
    previous: [f32; 2],
    kick: [f32; 2],
    levels: [f32; 2],
    last_mode: [Mode; 2],
    held: [bool; 2],
    age: [usize; 2],
    tone_age: usize,
    last_sides: u8,
}
impl Coils {
    pub fn incoming(&mut self, game: crate::adaptive::Updates) {
        self.updates = game;
    }
    pub fn levels(&mut self, levels: [f32; 2]) {
        self.levels = levels;
    }
    pub fn play(&mut self, cue: Cue, gain: f32) {
        for (side, voice) in self.voices.iter_mut().enumerate() {
            if cue.mask() & (1 << side) != 0 {
                *voice = Some((cue, 0, gain));
            }
        }
    }
    pub fn silence(&mut self) -> [u8; 32] {
        let route = self.last_sides;
        let age = self.tone_age;
        *self = Self {
            last_sides: route,
            tone_age: age,
            ..Default::default()
        };
        self.render([[0.; 2]; 8], Config::Off, [0.; 2], None)
    }
    fn mix_block(
        &mut self,
        m: CoilMix,
        grips: &mut [[f32; 2]; 8],
        trigger: &mut [f32; 8],
        sides: &mut u8,
    ) {
        for (n, pair) in grips.iter_mut().enumerate() {
            let mut sample = [0f32; 4];
            if m.enhance {
                for side in 0..2 {
                    let level = self.levels[side];
                    self.kick[side] =
                        (self.kick[side] * 0.972).max((level - self.previous[side]).max(0.));
                    self.previous[side] = level;
                    self.phase[side] =
                        (self.phase[side] + [m.low_hz, m.high_hz][side] as f32 / 1000.).fract();
                    let gain = level * (0.42 + self.kick[side] * m.impact as f32 * 0.004);
                    sample[side] = gain * (self.phase[side] * std::f32::consts::TAU).sin();
                    sample[side + 2] = sample[side] * m.triggers as f32 * 0.01;
                }
            }
            for (i, voice) in self.voices.iter_mut().enumerate() {
                if let Some((cue, age, gain)) = *voice {
                    if let Some(x) = cue.sample(age) {
                        sample[i] += x * gain;
                        *voice = Some((cue, age + 1, gain));
                    } else {
                        *voice = None;
                    }
                }
            }
            for side in 0..2 {
                pair[side] = (pair[side] + sample[side]).clamp(-1., 1.);
                let x = sample[side + 2].clamp(-1., 1.);
                if x != 0. {
                    *sides |= 1 << side;
                    if x.abs() > trigger[n].abs() {
                        trigger[n] = x;
                    }
                }
            }
        }
    }
    // The 1 kHz stream has two independent grips and ONE routable trigger
    // sample. A simultaneous press shares the stronger waveform on both sides.
    pub fn render(
        &mut self,
        mut grips: [[f32; 2]; 8],
        config: Config,
        axes: [f32; 2],
        test: Option<Motor>,
    ) -> [u8; 32] {
        let mut trigger = [0.; 8];
        let mut sides = 0;
        if let Some(motor) = test {
            for i in 0..8 {
                let n = self.tone_age;
                self.tone_age += 1;
                let sample = if n < 320 {
                    0.32 * (n as f32 * std::f32::consts::TAU * 0.125).sin() * (1. - n as f32 / 320.)
                } else {
                    0.
                };
                match motor {
                    Motor::LeftGrip => grips[i] = [sample, 0.],
                    Motor::RightGrip => grips[i] = [0., sample],
                    Motor::LeftTrigger | Motor::RightTrigger => {
                        trigger[i] = sample;
                        sides = if motor == Motor::LeftTrigger { 1 } else { 2 };
                    }
                }
            }
        } else if let Config::Apex6 { triggers, .. } = config {
            let triggers =
                self.game
                    .render(triggers, axes, std::mem::take(&mut self.updates), true);
            for (side, e) in triggers.into_iter().enumerate() {
                let x = if e.mode == Mode::Off { 0. } else { axes[side] };
                let threshold = (e.start as f32 / 100.).max(0.02);
                let was = self.held[side] && self.last_mode[side] == e.mode;
                self.last_mode[side] = e.mode;
                self.held[side] = x.is_finite()
                    && x >= if was {
                        (threshold - 0.03).max(0.01)
                    } else {
                        threshold
                    };
                if !was && self.held[side] {
                    self.age[side] = 0;
                }
                if !self.held[side] || e.mode == Mode::Off {
                    continue;
                }
                for v in &mut trigger {
                    let n = self.age[side];
                    self.age[side] = n.wrapping_add(1);
                    let envelope = match e.mode {
                        Mode::Pulse if n < 64 => 1. - n as f32 / 64.,
                        Mode::Buzz => x.clamp(0., 1.),
                        Mode::Vibration => 1.,
                        _ => continue,
                    };
                    sides |= 1 << side;
                    let sample = 0.006
                        * e.strength as f32
                        * envelope
                        * ((n % 1000) as f32
                            * std::f32::consts::TAU
                            * if e.mode == Mode::Vibration {
                                e.frequency as f32
                            } else {
                                125.
                            }
                            / 1000.)
                            .sin();
                    if sample.abs() > f32::abs(*v) {
                        *v = sample;
                    }
                }
            }
        }
        if let Some(m) = config.mix() {
            self.mix_block(m, &mut grips, &mut trigger, &mut sides);
        }
        let mut data = protocol::waveform(grips);
        // Send one neutral block to the last active trigger route on release.
        let previous = std::mem::replace(&mut self.last_sides, sides);
        if sides == 0 {
            sides = previous;
        }
        if sides != 0 {
            data[4] |= 4 | (sides - 1);
            for (n, x) in trigger.into_iter().enumerate() {
                data[5 + 3 * n] = (128. + 127. * x).round() as u8;
            }
            data[31] = data[2..31].iter().fold(0u8, |s, b| s.wrapping_add(*b));
        }
        data
    }
}
#[cfg(test)]
mod tests {
    use super::super::{apex, protocol::Layout, Bus, Session};
    use super::*;
    use std::sync::{Arc, Mutex};
    struct V2 {
        layout: Layout,
        model: u8,
        reply: Vec<u8>,
        log: Arc<Mutex<Vec<Vec<u8>>>>,
    }
    impl Transport for V2 {
        fn layout(&self) -> &Layout {
            &self.layout
        }
        fn write(&mut self, frame: &[u8; 32]) -> Result<()> {
            self.log.lock().unwrap().push(self.layout.wrap(frame));
            if frame[0] == 0xec {
                self.reply = vec![0; 31];
                self.reply[2] = self.model;
                self.reply[12] = 2;
                self.reply[14] = 0xec;
            }
            if frame[2] == 1 {
                self.reply = vec![0x5a, 0xa5, 1, 1, 0, self.model, 2, 0, 0, 0, 0, 5, 0];
            }
            Ok(())
        }
        fn read(&mut self, _: i32) -> Result<Vec<u8>> {
            Ok(std::mem::take(&mut self.reply))
        }
    }
    fn v2(model: u8) -> V2 {
        let descriptor = [
            6, 0xa0, 0xff, 9, 1, 0xa1, 1, 0x75, 8, 0x95, 31, 0x85, 4, 0x81, 2, 0x85, 3, 0x91, 2,
            0xc0,
        ];
        V2 {
            layout: Layout::parse(&descriptor).unwrap(),
            model,
            reply: vec![],
            log: Default::default(),
        }
    }
    #[test]
    fn apex4_checks_identity_and_releases_only_the_active_side() {
        for size in [31, 63] {
            let mut io = v2(84);
            io.layout.output_id = 5;
            io.layout.output_size = size;
            let log = io.log.clone();
            let identity = identify_force(&mut io, &AtomicBool::new(false)).unwrap();
            let mut pad = ForcePad {
                io: Box::new(io),
                identity,
                current: Default::default(),
                rumble: [0; 2],
            };
            pad.apply([
                Effect::default(),
                Effect {
                    mode: Mode::Resistance,
                    start: 25,
                    strength: 20,
                    ..Effect::default()
                },
            ])
            .unwrap();
            pad.release().unwrap();
            let writes = log.lock().unwrap();
            assert_eq!(writes.len(), 4);
            assert_eq!(writes[1].len(), size + 1);
            assert_eq!(&writes[1][..9], &[5, 160, 1, 0, 2, 1, 48, 13, 0]);
            assert_eq!(&writes[3][..6], &[5, 160, 1, 0, 2, 0]);
        }
        let mut bad = v2(128);
        bad.layout.output_id = 5;
        assert!(identify_force(&mut bad, &AtomicBool::new(false)).is_err());
    }
    #[test]
    fn changing_game_audio_rebinds_the_sink_with_four_coils_enabled() {
        use crate::{feedback::FeedbackConfig, profile::GamepadTarget};
        let mut cfg = FeedbackConfig {
            flydigi: Config::Apex6 {
                triggers: Default::default(),
                mix: Some(CoilMix {
                    enhance: false,
                    low_hz: 80,
                    high_hz: 180,
                    impact: 45,
                    triggers: 0,
                }),
            },
            ..Default::default()
        };
        let local = cfg.hardware_route(GamepadTarget::DualSense);
        assert!(local.flydigi_grips());
        cfg.audio_haptics_enabled = true;
        assert_ne!(local, cfg.hardware_route(GamepadTarget::DualSense));
        assert_eq!(local, cfg.hardware_route(GamepadTarget::None));
    }
    #[test]
    fn routed_cues_and_game_rumble_use_selected_motors_and_stop() {
        let mix = CoilMix {
            enhance: true,
            low_hz: 80,
            high_hz: 180,
            impact: 45,
            triggers: 60,
        };
        let cfg = Config::Apex6 {
            triggers: Default::default(),
            mix: Some(mix),
        };
        let mut c = Coils::default();
        for pattern in [
            Pattern::Click,
            Pattern::Shot,
            Pattern::Heavy,
            Pattern::Double,
            Pattern::Ramp,
            Pattern::Latch,
        ] {
            let cue = Cue {
                pattern,
                strength: Intensity::Medium,
                motor: Destination::RightTrigger,
            };
            let setting = crate::profile::CueStrength::Coil(cue);
            let json = serde_json::to_value(setting).unwrap();
            assert_eq!(json["coil"]["motor"], "right_trigger");
            assert_eq!(
                serde_json::from_value::<crate::profile::CueStrength>(json).unwrap(),
                setting
            );
            c.play(cue, 1.);
            let out = c.render([[0.; 2]; 8], cfg, [0.; 2], None);
            assert_eq!(out[4], 0x9d);
            // A ramp starts below one quantization step. Check the complete block.
            assert!(out[5..29].chunks_exact(3).any(|s| s[0] != 128));
            assert!(out[5..29].chunks_exact(3).all(|s| s[1..] == [128, 128]));
            assert!(c.silence()[5..29].iter().all(|x| *x == 128));
        }
        c.levels([1., 0.]);
        let out = c.render([[0.; 2]; 8], cfg, [0.; 2], None);
        assert_eq!(out[4], 0x9c);
        assert_ne!(out[6], 128);
        assert_eq!(out[7], 128);
        assert!(c.silence()[5..29].iter().all(|x| *x == 128));
    }
    #[test]
    fn reject_wrong_model_and_invalid_effects_before_control() {
        let pad = v2(130);
        let log = pad.log.clone();
        assert!(run_force(
            Box::new(pad),
            &Bus::default(),
            &AtomicBool::new(false),
            false
        )
        .is_err());
        let l = log.lock().unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].len(), 32);
        assert_eq!(&l[0][..6], &[3, 90, 165, 1, 2, 3]);
        let mut e = Effect {
            mode: Mode::Resistance,
            start: 30,
            strength: 50,
            ..Effect::default()
        };
        assert!(Config::Apex6 {
            mix: None,
            triggers: [e; 2]
        }
        .validate()
        .is_err());
        e.strength = 101;
        assert!(Config::Apex5 { triggers: [e; 2] }.validate().is_err());
    }
    #[test]
    fn force_parameters_are_independent_and_old_profiles_load() {
        let mut e: Effect =
            serde_json::from_str(r#"{"mode":"break","start":25,"strength":50}"#).unwrap();
        assert_eq!(e.sync, SyncPoint::Manual);
        assert_eq!(&force(0, e)[6..12], &[3, 48, 38, 32, 0, 0]);
        e.end = 75;
        e.strength = 100;
        assert_eq!(&force(1, e)[5..12], &[2, 3, 48, 96, 64, 0, 0]);
        e.mode = Mode::Vibration;
        e.frequency = 15;
        assert_eq!(&force(1, e)[5..12], &[2, 2, 48, 1, 64, 15, 0]);
        e.mode = Mode::Break;
        e.sync = SyncPoint::Both;
        let s = e.synced(0.1, 0.9, 0.25, true);
        assert_eq!((s.start, s.end), (30, 90));
        let fallback = e.synced(0.1, 0.9, -1., false);
        assert_eq!((fallback.start, fallback.end), (25, 75));
    }
    #[test]
    fn game_effects_decode_right_first_and_preserve_unmodified_side() {
        let pair = [Effect {
            mode: Mode::Game,
            strength: 100,
            ..Default::default()
        }; 2];
        let mut game = GameEffects::default();
        let weapon = [0x25, 0x44, 0, 7, 0, 0, 0, 0, 0, 0, 0];
        let zones = [0x21, 0x05, 0, 0xc0, 1, 0, 0, 0, 0, 0, 0];
        let initial = game.render(pair, [0.; 2], [Some(weapon), None], false);
        assert_eq!(initial[0].mode, Mode::Off);
        assert_eq!(initial[1].mode, Mode::Break);
        assert_eq!((initial[1].start, initial[1].end), (20, 60));
        let next = game.render(pair, [0.; 2], [None, Some(zones)], false);
        assert_eq!(next[1], initial[1]);
        assert_eq!(next[0].strength, 12);
        let gap = game.render(pair, [0.11, 0.], [Some([5; 11]), None], false);
        assert!(gap.iter().all(|e| e.mode == Mode::Off));
        assert_eq!(
            game.render(pair, [0.21, 0.], [None; 2], false)[0].strength,
            100
        );
        assert_eq!(
            game.render(pair, [0.; 2], [None, Some([255; 11])], false)[0].mode,
            Mode::Off
        );
    }
    #[test]
    fn bow_and_ramp_track_travel_and_release_on_coils() {
        let mut game = GameEffects::default();
        let bow = Effect {
            mode: Mode::Bow,
            start: 10,
            end: 70,
            strength: 70,
            snap: 60,
            ..Default::default()
        };
        let pair = [
            bow,
            Effect {
                mode: Mode::Progressive,
                ..bow
            },
        ];
        let low = game.render(pair, [0.2; 2], [None; 2], false);
        let high = game.render(pair, [0.6; 2], [None; 2], false);
        assert!(low[0].strength < high[0].strength && low[1].strength < high[1].strength);
        assert_eq!(
            game.render(pair, [0.8; 2], [None; 2], false)[0].mode,
            Mode::Off
        );
        assert_eq!(
            game.render(pair, [0.3; 2], [None; 2], false)[0].mode,
            Mode::Break
        );
        let mut c = Coils::default();
        let config = Config::Apex6 {
            mix: None,
            triggers: [Effect {
                mode: Mode::Game,
                strength: 100,
                ..Default::default()
            }; 2],
        };
        c.incoming([Some([0x22, 0x82, 0, 63, 0, 0, 0, 0, 0, 0, 0]), None]);
        for _ in 0..12 {
            c.render([[0.; 2]; 8], config, [0., 0.5], None);
        }
        let release = c.render([[0.; 2]; 8], config, [0., 0.8], None);
        assert_eq!(release[4], 0x9d);
        assert_ne!(release[8], 128);
        c.silence();
        assert_eq!(c.render([[0.; 2]; 8], config, [0., 0.8], None)[4], 0x98);
    }
    #[test]
    fn independent_force_updates_and_cleanup_never_touch_profile() {
        let pad = v2(128);
        let log = pad.log.clone();
        let mut device = ForcePad {
            io: Box::new(pad),
            identity: [128, 2],
            current: Default::default(),
            rumble: [0; 2],
        };
        let e = Effect {
            mode: Mode::Resistance,
            start: 25,
            strength: 20,
            ..Effect::default()
        };
        let pair = [
            e,
            Effect {
                mode: Mode::Break,
                ..e
            },
        ];
        device.apply(pair).unwrap();
        device.apply(pair).unwrap();
        device
            .apply([
                Effect::default(),
                Effect {
                    mode: Mode::Lock,
                    ..e
                },
            ])
            .unwrap();
        device.release().unwrap();
        drop(device);
        let l = log.lock().unwrap();
        assert!(l.iter().all(|b| b[3] == 0x51 || b[3] == 1));
        assert_eq!(&l[0][..11], &[3, 90, 165, 81, 6, 1, 1, 1, 48, 13, 0]);
        assert_eq!(
            l.iter()
                .filter(|b| b[3] == 81)
                .map(|b| (b[6], b[7]))
                .collect::<Vec<_>>(),
            [(1, 1), (2, 3), (1, 0), (2, 4), (2, 0)]
        );
    }
    #[test]
    fn test_waveforms_are_short_and_individually_routed() {
        for (motor, mask, column) in [
            (Motor::LeftGrip, 0x98, 1),
            (Motor::RightGrip, 0x98, 2),
            (Motor::LeftTrigger, 0x9c, 0),
            (Motor::RightTrigger, 0x9d, 0),
        ] {
            let mut c = Coils::default();
            for step in 0..43 {
                let packet = c.render([[0.; 2]; 8], Config::Off, [0.; 2], Some(motor));
                assert_eq!(packet[4], mask);
                assert_eq!(
                    packet[31],
                    packet[2..31].iter().copied().fold(0u8, u8::wrapping_add)
                );
                for i in 0..3 {
                    assert_eq!(
                        (5 + i..29).step_by(3).any(|ix| packet[ix] != 128),
                        i == column && step < 40
                    );
                }
            }
        }
    }
    #[test]
    fn pulse_rearms_on_release_and_preserves_game_audio() {
        let mut c = Coils::default();
        let cfg = Config::Apex6 {
            mix: None,
            triggers: [Effect {
                mode: Mode::Pulse,
                start: 25,
                strength: 50,
                ..Effect::default()
            }; 2],
        };
        let mut next = |axes| {
            let p = c.render([[1., -1.]; 8], cfg, axes, None);
            assert_eq!(&p[6..8], &[255, 0]);
            p[4]
        };
        for _ in 0..8 {
            assert_eq!(next([0.3, 0.4]), 0x9e);
        }
        assert_eq!(next([0.24, 0.5]), 0x9e);
        assert_eq!(next([0., 0.5]), 0x98);
        assert_eq!(next([1., 0.5]), 0x9c);
    }
    #[test]
    fn trigger_only_does_not_change_grip_modes() {
        let (factory, log) = apex::tests::factory();
        let mut device = apex::Apex::open(
            factory().unwrap(),
            Arc::new(AtomicBool::new(false)),
            None,
            true,
            false,
            false,
        )
        .unwrap();
        device.stop().unwrap();
        let records = log.lock().unwrap();
        let modes = records
            .iter()
            .filter(|b| b[2] == 0x53)
            .map(|b| b[5])
            .collect::<Vec<_>>();
        assert_eq!(modes, [2, 2, 0, 1]);
    }
    #[test]
    fn profile_switch_preserves_sdl_until_grip_audio_is_requested() {
        use crate::{
            feedback::{FeedbackConfig, HardwareRoute},
            profile::GamepadTarget,
        };
        let mut cfg = FeedbackConfig::default();
        assert_eq!(cfg.hardware_route(GamepadTarget::None), HardwareRoute::Sdl);
        assert!(serde_json::to_value(&cfg).unwrap().get("flydigi").is_none());
        cfg.flydigi = Config::Apex6 {
            mix: None,
            triggers: [Effect {
                mode: Mode::Buzz,
                start: 30,
                strength: 20,
                ..Effect::default()
            }; 2],
        };
        let triggers = cfg.hardware_route(GamepadTarget::None);
        assert!(!triggers.flydigi_grips());
        assert_eq!(triggers, cfg.hardware_route(GamepadTarget::DualSense));
        cfg.audio_haptics_enabled = true;
        assert_eq!(triggers, cfg.hardware_route(GamepadTarget::None));
        assert!(cfg.hardware_route(GamepadTarget::DualSense).flydigi_grips());
        assert_eq!(
            serde_json::from_value::<FeedbackConfig>(serde_json::to_value(&cfg).unwrap()).unwrap(),
            cfg
        );
        cfg.dualsense_triggers = true;
        assert!(cfg.validate().is_err());
    }
    #[test]
    fn detection_never_switches_motor_modes() {
        let (factory, log) = apex::tests::factory();
        let mut worker =
            Session::open(factory, None, Config::Off, false, Some(Preview::Detect)).unwrap();
        let until = Instant::now() + Duration::from_secs(2);
        while worker.bus.status().state == "starting" && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        worker.stop().unwrap();
        assert_eq!(worker.bus.status().route, "apex6");
        assert_eq!(
            log.lock().unwrap().iter().map(|b| b[2]).collect::<Vec<_>>(),
            [1]
        );
    }
}
