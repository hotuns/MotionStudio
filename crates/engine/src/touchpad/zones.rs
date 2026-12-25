use super::TouchContact;
use anyhow::{ensure, Result};
use flexinput_core::touchzones::{locate_unit, zone_count};
use serde::{Deserialize, Serialize};

pub const PINS: [&str; 12] = [
    "touch_zone_1",
    "touch_zone_2",
    "touch_zone_3",
    "touch_zone_4",
    "touch_zone_5",
    "touch_zone_6",
    "touch_zone_press_1",
    "touch_zone_press_2",
    "touch_zone_press_3",
    "touch_zone_press_4",
    "touch_zone_press_5",
    "touch_zone_press_6",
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
                && (2..=6).contains(&self.modes.len()),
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
    pub buttons: [bool; PINS.len()],
    pub mouse: [TouchContact; 2],
    pub clicks: [bool; 2],
    pub gestures: [TouchContact; 2],
}

#[derive(Default)]
pub(super) struct Router {
    owners: [Option<usize>; 2],
    press: [Option<usize>; 2],
    newest: usize,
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
            if self.owners[slot].is_none() {
                self.newest = slot;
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
                    self.owners[self.newest].or(self.owners[1 - self.newest])
                };
            }
            if let Some(id) = self.press[pad] {
                match layout.modes[id] {
                    Mode::Touch => out.buttons[6 + id] = true,
                    Mode::Press => out.buttons[id] = true,
                    Mode::Mouse => out.clicks[pad] = true,
                    _ => {}
                }
            }
        }
        out
    }
}

// v0.38.2 multiplexed contact and click on the same input. Only rewrite
// binding fields, never profile names, action IDs or output strings.
pub(crate) fn upgrade(profile: &mut crate::profile::Profile) {
    fn migrate(mask: [bool; 6]) -> impl Fn(&mut String) + Copy {
        move |s| {
            if !s.contains("touch_zone_") {
                return;
            }
            let mut next = String::new();
            for part in s.split_inclusive(['+', '|']) {
                let token = part.trim_end_matches(['+', '|']).trim();
                if let Some(i) = PINS[..6]
                    .iter()
                    .position(|p| *p == token)
                    .filter(|i| mask[*i])
                {
                    next.push_str(&part.replace(token, PINS[i + 6]));
                } else {
                    next.push_str(part);
                }
            }
            *s = next;
        }
    }
    let mut legacy = [false; 6];
    if let Some(layout) = &mut profile.touchpad.zones {
        for (i, mode) in layout.modes.iter_mut().take(6).enumerate() {
            if *mode == Mode::Press {
                legacy[i] = true;
                *mode = Mode::Touch;
            }
        }
    }
    let remap = migrate(legacy);
    remap(&mut profile.gyro.activation);
    profile.gyro.pause_input.iter_mut().for_each(remap);
    profile.layer_reset_input.iter_mut().for_each(remap);
    for a in &mut profile.actions {
        remap(&mut a.input);
    }
    for b in profile.gamepad_bindings.iter_mut().flatten() {
        remap(&mut b.input);
    }
    for l in &mut profile.layers {
        remap(&mut l.input);
        l.exit_input.iter_mut().for_each(remap);
        l.disabled_inputs.iter_mut().for_each(remap);
        let mut local = legacy;
        if let Some(modes) = l
            .settings
            .get_mut("touchpad")
            .and_then(|v| v.pointer_mut("/zones/modes"))
            .and_then(|v| v.as_array_mut())
        {
            local.fill(false);
            for (i, mode) in modes.iter_mut().take(6).enumerate() {
                if mode.as_str() == Some("press") {
                    local[i] = true;
                    *mode = "touch".into();
                }
            }
        }
        let remap = migrate(local);
        for a in &mut l.actions {
            remap(&mut a.input);
        }
        if let Some(p) = &mut l.patch {
            for b in &mut p.pad {
                remap(&mut b.input);
            }
        }
        if let Some(g) = l.settings.get_mut("gyro") {
            for key in ["activation", "pause_input"] {
                if let Some(serde_json::Value::String(s)) = g.get_mut(key) {
                    remap(s);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn latest_contact_owns_press_until_switch_releases() {
        let layout = Layout {
            enabled: true,
            columns: vec![0.5],
            rows: vec![],
            modes: vec![Mode::Touch; 2],
        };
        let mut router = Router::default();
        let idle = TouchContact::default();
        let left = TouchContact {
            active: true,
            x: 0.2,
            ..idle
        };
        let right = TouchContact {
            active: true,
            x: 0.8,
            ..idle
        };
        let mut tick = |a, b, down| {
            router
                .route(&layout, [a, b], [down, false], false, 1, false)
                .buttons
        };
        tick(idle, idle, false);
        tick(left, idle, false);
        let both = tick(left, right, true);
        assert!(both[0] && both[1] && !both[6] && both[7]);
        let lifted = tick(left, idle, true);
        assert!(lifted[0] && !lifted[1] && !lifted[6] && lifted[7]);
        let released = tick(left, idle, false);
        assert!(released[0] && !released[7]);
        assert!(tick(right, idle, true)[6]);
        assert_eq!(tick(idle, idle, false), [false; 12]);
    }
}
