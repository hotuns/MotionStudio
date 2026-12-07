//! Short local effects sent through the active game's feedback route.
use flexinput_usbip::PcmSink;
use serde::{Deserialize, Serialize};
use std::{
    f64::consts::TAU,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Instant,
};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Route {
    Rumble,
    DualSense,
    Apex,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Pattern {
    Demo,
    Steady,
    Pulse,
    Ramp,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    Both,
    Left,
    Right,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Effect {
    pub route: Route,
    pub pattern: Pattern,
    pub channel: Channel,
    pub strength: u8,
    pub duration_ms: u16,
    pub hz: u16,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Report {
    pub session: u64,
    pub revision: u64,
    pub running: bool,
    pub complete: bool,
    pub step: usize,
    pub total: usize,
}

#[derive(Default)]
pub struct Port {
    blocked: Arc<AtomicBool>,
    test: Option<PcmSink>,
}
impl Port {
    pub fn connect(&mut self, mut game: PcmSink, test: PcmSink) -> PcmSink {
        self.blocked = Default::default();
        self.test = Some(test);
        let blocked = self.blocked.clone();
        Box::new(move |pcm| {
            if !blocked.load(Ordering::Acquire) {
                game(pcm)
            }
        })
    }
    pub fn ready(&self) -> bool {
        self.test.is_some()
    }
    pub fn gate(&mut self, on: bool) {
        if on {
            self.blocked.store(true, Ordering::Release);
        }
        if let Some(write) = &mut self.test {
            write(&[]);
        }
        if !on {
            self.blocked.store(false, Ordering::Release);
        }
    }
}

impl Effect {
    pub fn valid(&self) -> bool {
        (1..=100).contains(&self.strength)
            && (500..=3000).contains(&self.duration_ms)
            && (40..=300).contains(&self.hz)
    }
    // A short fade on either edge avoids a hard discontinuity in the PCM path.
    fn voice(&self, ms: f64, side: usize) -> f64 {
        if ms < 0. {
            return 0.;
        }
        let tone = |start: f64, length: f64, hz: f64, level: f64| {
            let t = ms - start;
            if !(0.0..length).contains(&t) {
                return 0.;
            }
            let envelope = level * (t.min(length - t) / 6.).min(1.);
            if self.route == Route::Rumble {
                envelope
            } else {
                envelope * (TAU * hz * t / 1000.).sin()
            }
        };
        let strength = f64::from(self.strength) / 100.;
        if self.pattern == Pattern::Demo {
            // Channel identification, fine texture, then a low double pulse.
            return strength
                * (tone(380. * side as f64, 260., 95., 0.8)
                    + tone(850., 720., 210., 0.42)
                    + tone(1790., 210., 60., 0.75)
                    + tone(2180., 420., 60., 1.));
        }
        if matches!(
            (self.channel, side),
            (Channel::Left, 1) | (Channel::Right, 0)
        ) {
            return 0.;
        }
        let len = f64::from(self.duration_ms);
        let hz = f64::from(self.hz);
        match self.pattern {
            Pattern::Pulse => {
                let start = (ms / 300.).floor() * 300.;
                tone(start, (len - start).min(135.), hz, strength)
            }
            Pattern::Ramp => tone(0., len, hz, strength * ms / len),
            _ => tone(0., len, hz, strength),
        }
    }
}

pub struct Playback {
    pub report: Report,
    effect: Effect,
    start: Instant,
    cursor: usize,
}

impl Playback {
    pub fn new(revision: u64, session: u64, effect: Effect) -> Self {
        let duration = if effect.pattern == Pattern::Demo {
            2700
        } else {
            usize::from(effect.duration_ms)
        };
        Self {
            report: Report {
                session,
                revision,
                running: true,
                complete: false,
                step: 0,
                total: duration + 200,
            },
            effect,
            start: Instant::now(),
            cursor: 0,
        }
    }
    pub fn rumble(&self) -> Option<[f32; 2]> {
        if self.effect.route != Route::Rumble {
            return None;
        }
        let ms = self.start.elapsed().as_secs_f64() * 1000. - 100.;
        Some(std::array::from_fn(|side| {
            self.effect.voice(ms, side) as f32
        }))
    }
    pub fn pump(&mut self, port: &mut Port) -> bool {
        let ms = self.start.elapsed().as_millis() as usize;
        self.report.step = ms.min(self.report.total);
        if ms >= self.report.total {
            self.report.complete = true;
            return false;
        }
        if self.effect.route == Route::Rumble {
            return true;
        }
        let stop = ms * 48;
        if stop.saturating_sub(self.cursor) > 48 * 40 {
            return false;
        }
        if stop <= self.cursor {
            return true;
        }
        let Some(write) = &mut port.test else {
            return false;
        };
        let mut pcm = vec![0u8; (stop - self.cursor) * 8];
        for (i, frame) in pcm.chunks_exact_mut(8).enumerate() {
            let t = (i + self.cursor) as f64 / 48. - 100.;
            for side in 0..2 {
                let value = (32767. * self.effect.voice(t, side)) as i16;
                let ix = 4 + 2 * side;
                frame[ix..ix + 2].copy_from_slice(&value.to_le_bytes());
            }
        }
        write(&pcm);
        self.cursor = stop;
        true
    }
}
