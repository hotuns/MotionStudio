use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Filter {
    #[default]
    Balanced,
    Legacy,
    MinimumPhase,
    Direct,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
// Older development profiles also contain eq_enabled, eq_db and levels.
// Discard them on load so waveform compensation cannot survive a profile switch.
#[serde(default)]
pub struct Tuning {
    pub ds_filter: Filter,
    pub ds_double: bool,
    pub apex_filter: Filter,
    pub ducking: bool,
}

impl Default for Tuning {
    fn default() -> Self {
        Self {
            ds_filter: Filter::Balanced,
            ds_double: false,
            apex_filter: Filter::Balanced,
            ducking: true,
        }
    }
}
impl Tuning {
    pub fn valid(&self) -> bool {
        self.apex_filter != Filter::Direct
    }
}

#[derive(Default)]
pub(super) struct Mixer {
    envelope: [f32; 2],
    duck: [f32; 2],
    pub limited: u64,
    pub ducked: u64,
}
impl Mixer {
    pub fn mix(&mut self, side: usize, x: f32, ordinary: f32, t: &Tuning) -> f32 {
        self.envelope[side] = x.abs().max(self.envelope[side] * 0.975);
        let target = if t.ducking {
            ((self.envelope[side] - 0.003) / 0.035).clamp(0., 1.)
        } else {
            0.
        };
        let duck = &mut self.duck[side];
        *duck += (target - *duck) * if target > *duck { 0.60 } else { 0.025 };
        if *duck > 0.05 && ordinary != 0. {
            self.ducked += 1;
        }
        let extra = ordinary * (1. - 0.9 * *duck);
        // Only attenuate the synthesized carrier when it would mask a peak.
        let room = (1. - x.abs()).max(0.);
        let mixed = x + if extra * x > 0. {
            extra.clamp(-room, room)
        } else {
            extra
        };
        if mixed.abs() <= 0.94 {
            return mixed;
        }
        self.limited += 1;
        mixed.signum() * (0.94 + 0.06 * ((mixed.abs() - 0.94) / 0.06).tanh())
    }
}
