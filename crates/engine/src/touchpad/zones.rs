use super::TouchContact;
use anyhow::{ensure, Result};
use flexinput_core::touchzones::{locate_unit, zone_count};
use serde::{Deserialize, Serialize};

pub const PINS: [&str; 6] = [
    "touch_zone_1",
    "touch_zone_2",
    "touch_zone_3",
    "touch_zone_4",
    "touch_zone_5",
    "touch_zone_6",
];

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Touch,
    Press,
    Mouse,
    Swipe,
    Off,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    pub enabled: bool,
    pub columns: Vec<f32>,
    pub rows: Vec<f32>,
    pub modes: Vec<Mode>,
}

impl Layout {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.columns.len() <= 2
                && self.rows.len() <= 1
                && self.modes.len() == zone_count(&self.columns, &self.rows)
                && (2..=PINS.len()).contains(&self.modes.len()),
            "Invalid touch zone count"
        );
        for edges in [&self.columns, &self.rows] {
            let mut prev = 0.;
            for &edge in edges.iter().chain([1.].iter()) {
                ensure!(
                    edge.is_finite() && edge - prev >= 0.09999,
                    "Invalid touch divider"
                );
                prev = edge;
            }
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Routing {
    pub buttons: [bool; 6],
    pub mouse: [TouchContact; 2],
    pub clicks: [bool; 2],
    pub gestures: [TouchContact; 2],
}

#[derive(Default)]
pub(super) struct Router {
    owners: [Option<usize>; 2],
    press: [Option<usize>; 2],
    armed: bool,
    last: Option<u64>,
}

impl Router {
    pub fn route(
        &mut self,
        layout: &Layout,
        contacts: [TouchContact; 2],
        clicks: [bool; 2],
        split: bool,
        now: u64,
        snapshot: bool,
    ) -> Routing {
        let mut out = Routing::default();
        let neutral = contacts.iter().all(|c| !c.active) && !clicks.contains(&true);
        if snapshot || self.last.is_some_and(|t| now < t || now - t > 100_000_000) {
            *self = Self::default();
        }
        self.last = Some(now);
        self.armed |= neutral;
        if !self.armed || snapshot {
            return out;
        }
        // Keep each contact on the original route until release, even across dividers.
        for (slot, contact) in contacts.into_iter().enumerate() {
            if !contact.active {
                self.owners[slot] = None;
                continue;
            }
            let id = *self.owners[slot].get_or_insert_with(|| {
                locate_unit(contact.x, contact.y, &layout.columns, &layout.rows).0
            });
            match layout.modes[id] {
                Mode::Touch => out.buttons[id] = true,
                Mode::Mouse => out.mouse[slot] = contact,
                Mode::Swipe => out.gestures[slot] = contact,
                _ => {}
            }
        }
        // Physical clicks can arrive just before the coordinates in the same report.
        for pad in 0..if split { 2 } else { 1 } {
            if !clicks[pad] {
                self.press[pad] = None;
                continue;
            }
            if self.press[pad].is_none() {
                self.press[pad] = if split {
                    self.owners[pad]
                } else {
                    self.owners[0].or(self.owners[1])
                };
            }
            if let Some(id) = self.press[pad] {
                match layout.modes[id] {
                    Mode::Press => out.buttons[id] = true,
                    Mode::Mouse => out.clicks[pad] = true,
                    _ => {}
                }
            }
        }
        out
    }
}
