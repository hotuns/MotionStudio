//! Physical left and right pads reuse the Studio area router and FlexInput
//! swipe detector. Each pad owns its contact, click and gesture lifetime.
use super::{zones, NativeSwipes, TouchContact};
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    #[default]
    Buttons,
    Mouse,
    Swipe,
    Trigger,
    Off,
    Zones,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub modes: [Mode; 2],
    pub layouts: [zones::Layout; 2],
    pub force: [f32; 2],
    pub click: [bool; 2],
    pub motion: [bool; 2],
    pub trigger_click: bool,
    pub hd: bool,
}
// Game profiles are TOML. Keep two real layouts, even when one is unused,
// so single-sided configuration never serializes a null array element.
impl Default for Settings {
    fn default() -> Self {
        Self {
            modes: [Mode::Buttons; 2],
            layouts: std::array::from_fn(|_| zones::Layout {
                enabled: true,
                columns: vec![0.5],
                rows: vec![],
                modes: vec![zones::Mode::Touch; 2],
            }),
            force: [0.; 2],
            click: [false; 2],
            motion: [false; 2],
            trigger_click: false,
            hd: false,
        }
    }
}
impl Settings {
    pub(super) fn validate(&self) -> Result<()> {
        for i in 0..2 {
            ensure!(
                self.force[i].is_finite() && (0.0..=1.).contains(&self.force[i]),
                "Invalid trackpad click force"
            );
            self.layouts[i].validate()?;
        }
        Ok(())
    }
    pub(crate) fn feedback(&self) -> bool {
        self.click.contains(&true) || self.motion.contains(&true) || self.hd || self.trigger_click
    }
    pub(super) fn mouse(&self) -> bool {
        self.modes.contains(&Mode::Mouse)
            || (0..2).any(|i| {
                self.modes[i] == Mode::Zones && self.layouts[i].modes.contains(&zones::Mode::Mouse)
            })
    }
}

pub const PINS: [&str; 24] = [
    "touch1_zone_1",
    "touch1_zone_2",
    "touch1_zone_3",
    "touch1_zone_4",
    "touch1_zone_5",
    "touch1_zone_6",
    "touch1_zone_press_1",
    "touch1_zone_press_2",
    "touch1_zone_press_3",
    "touch1_zone_press_4",
    "touch1_zone_press_5",
    "touch1_zone_press_6",
    "touch2_zone_1",
    "touch2_zone_2",
    "touch2_zone_3",
    "touch2_zone_4",
    "touch2_zone_5",
    "touch2_zone_6",
    "touch2_zone_press_1",
    "touch2_zone_press_2",
    "touch2_zone_press_3",
    "touch2_zone_press_4",
    "touch2_zone_press_5",
    "touch2_zone_press_6",
];

pub(super) struct Router {
    sides: [zones::Router; 2],
    gestures: [NativeSwipes; 2],
    pub buttons: [bool; 24],
}
impl Default for Router {
    fn default() -> Self {
        Self {
            sides: Default::default(),
            gestures: std::array::from_fn(|_| NativeSwipes::new()),
            buttons: [false; 24],
        }
    }
}
impl Router {
    pub fn reset(&mut self) {
        self.sides = Default::default();
        self.buttons.fill(false);
        for g in &mut self.gestures {
            g.reset();
        }
    }
    pub fn route(
        &mut self,
        settings: &Settings,
        fields: [TouchContact; 2],
        clicks: [bool; 2],
        now: u64,
        snapshot: bool,
    ) -> zones::Routing {
        let mut out = zones::Routing::default();
        self.buttons.fill(false);
        for i in 0..2 {
            match settings.modes[i] {
                Mode::Zones => {
                    let layout = &settings.layouts[i];
                    let one = self.sides[i].route(
                        layout,
                        [fields[i], TouchContact::default()],
                        [clicks[i], false],
                        false,
                        now,
                        snapshot,
                    );
                    self.buttons[i * 12..(i + 1) * 12].copy_from_slice(&one.buttons);
                    out.mouse[i] = one.mouse[0];
                    out.clicks[i] = one.clicks[0];
                    out.gestures[i] = one.gestures[0];
                }
                Mode::Mouse => {
                    out.mouse[i] = fields[i];
                    out.clicks[i] = clicks[i];
                }
                Mode::Swipe => out.gestures[i] = fields[i],
                Mode::Trigger | Mode::Off | Mode::Buttons => {}
            }
        }
        out
    }
    pub fn swipes(&mut self, fields: [TouchContact; 2], now: u64, snapshot: bool) -> [bool; 8] {
        let mut out = [false; 8];
        for (i, gesture) in self.gestures.iter_mut().enumerate() {
            let mut contacts = [TouchContact::default(); 2];
            contacts[i] = fields[i];
            out[4 * i..4 * i + 4].copy_from_slice(&gesture.tick(contacts, true, now, snapshot));
        }
        out
    }
}
