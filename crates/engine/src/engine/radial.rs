//! Button-held, release-to-select menus over the existing physical event FIFO.
use super::{ActionPins, Engine, AXES};
use crate::profile::BUTTONS;
use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Menu {
    pub button: String,
    pub left: bool,
    pub slots: Vec<Slot>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    pub label: String,
    pub output: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct View {
    pub labels: Vec<String>,
    pub selected: Option<usize>,
    pub left: bool,
}
pub(crate) fn validate(menus: &[Menu]) -> Result<()> {
    ensure!(menus.len() <= 8, "At most eight radial menus per profile");
    for (i, m) in menus.iter().enumerate() {
        ensure!(
            BUTTONS.contains(&m.button.as_str())
                && !menus[..i].iter().any(|other| other.button == m.button),
            "Invalid or duplicate radial menu button"
        );
        ensure!(
            matches!(m.slots.len(), 4 | 6 | 8 | 12),
            "Invalid radial menu size"
        );
        for slot in &m.slots {
            ensure!(
                slot.label.chars().count() <= 24 && !slot.label.chars().any(char::is_control),
                "Invalid radial menu label"
            );
            ensure!(
                slot.output.is_empty()
                    || crate::bindings::action_outputs(&slot.output).is_some_and(|parts| parts
                        .iter()
                        .all(|v| crate::layers::operation(v).is_none())),
                "Invalid radial menu output"
            );
        }
    }
    Ok(())
}

struct Open {
    menu: usize,
    edges: Vec<f32>,
    selected: Option<usize>,
}
impl Open {
    fn point(&mut self, [x, y]: [f32; 2]) {
        let (angle, r) = flexinput_core::menu::radial_unit(x, y);
        if r < 0.27 {
            self.selected = None;
            return;
        }
        if r < 0.38 && self.selected.is_none() {
            return;
        }
        let count = (self.edges.len() + 1) as f32;
        let offset = (angle + 0.5 / count).fract();
        let (next, local, _) =
            flexinput_core::touchzones::locate_unit(offset, 0., &self.edges, &[]);
        if let Some(prev) = self.selected {
            let delta = prev.abs_diff(next);
            if (delta == 1 || delta == self.edges.len()) && local.min(1. - local) < 0.045 {
                return;
            }
        }
        self.selected = Some(next);
    }
}

#[derive(Default)]
pub(super) struct State {
    positions: [[f32; 2]; 2],
    held: u64,
    open: Option<Open>,
    // Suppress a deflected stick after release until it has returned to rest.
    blocked: [bool; 2],
    source: usize,
    pub(super) pulse: Option<(u64, ActionPins)>,
}
impl State {
    pub(super) fn axis(&mut self, index: u8, value: i16) -> i16 {
        if index >= 4 {
            return value;
        }
        let i = index as usize / 2;
        self.positions[i][index as usize % 2] = super::axis_from_i16(value);
        if !self.blocked[i] {
            return value;
        }
        if let Some(open) = self.open.as_mut().filter(|_| self.source == i) {
            open.point(self.positions[i]);
        } else {
            let [x, y] = self.positions[i];
            if x.hypot(y) < 0.18 {
                self.blocked[i] = false;
            }
        }
        0
    }
}
impl Engine {
    /// Cheap change detection for the host, without allocating labels per tick.
    pub fn radial_selection(&self) -> Option<(usize, Option<usize>)> {
        self.radial.open.as_ref().map(|o| (o.menu, o.selected))
    }

    pub fn radial_view(&self) -> Option<View> {
        let open = self.radial.open.as_ref()?;
        let menu = self.profile.radial_menus.get(open.menu)?;
        Some(View {
            left: menu.left,
            selected: open.selected,
            labels: menu
                .slots
                .iter()
                .map(|s| {
                    if s.output.is_empty() {
                        return String::new();
                    }
                    if !s.label.trim().is_empty() {
                        return s.label.clone();
                    }
                    s.output
                        .split('+')
                        .map(|p| p.split_once(':').map_or(p, |(_, k)| k))
                        .collect::<Vec<_>>()
                        .join("+")
                })
                .collect(),
        })
    }
    pub(super) fn cancel_radial(&mut self) {
        self.radial.open = None;
        self.keys_dirty |= self.radial.pulse.take().is_some();
    }
    pub(super) fn radial_button(&mut self, index: u8, down: bool, live: bool, now: u64) -> bool {
        if self.profile.radial_menus.is_empty() {
            return false;
        }
        let Some(i) = self
            .profile
            .radial_menus
            .iter()
            .position(|m| m.button == BUTTONS[index as usize])
        else {
            return false;
        };
        let mask = 1u64 << index;
        let was = self.radial.held & mask != 0;
        if down {
            self.radial.held |= mask
        } else {
            self.radial.held &= !mask
        }
        if !live || self.measuring.is_some() {
            self.cancel_radial();
            return true;
        }
        if was == down {
            return true;
        }
        let menu = &self.profile.radial_menus[i];
        if down && self.radial.open.is_none() {
            let side = usize::from(!menu.left);
            self.radial.source = side;
            self.radial.blocked[side] = true;
            let count = menu.slots.len();
            let mut open = Open {
                menu: i,
                edges: (1..count).map(|i| i as f32 / count as f32).collect(),
                selected: None,
            };
            open.point(self.radial.positions[side]);
            self.radial.open = Some(open);
            for axis in 2 * side..2 * side + 2 {
                self.set_raw_input(AXES[axis], super::Signal::Float(0.));
            }
            self.raw_sticks[side] = Default::default();
        } else if !down && self.radial.open.as_ref().is_some_and(|o| o.menu == i) {
            let open = self.radial.open.take().unwrap();
            let side = self.radial.source;
            let [x, y] = self.radial.positions[side];
            self.radial.blocked[side] = x.hypot(y) >= 0.18;
            if let Some(slot) = open
                .selected
                .and_then(|n| menu.slots.get(n))
                .filter(|s| !s.output.is_empty())
            {
                let mut pins = ActionPins::default();
                for part in slot.output.split('+') {
                    pins.add_output(part.trim())
                }
                if let Some(delta) = pins.wheel {
                    self.frame.scroll = delta;
                }
                self.radial.pulse = Some((
                    now.max(self.action_time_ns).saturating_add(65_000_000),
                    pins,
                ));
                self.keys_dirty = true;
            }
        }
        true
    }
    pub(super) fn update_radial_pulse(&mut self) {
        if let Some((end, pins)) = &self.radial.pulse {
            if self.action_time_ns >= *end {
                self.radial.pulse = None;
                self.keys_dirty = true;
            } else {
                pins.hold_pad(&mut self.physical_pad);
            }
        }
    }
}
