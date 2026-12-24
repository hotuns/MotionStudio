//! Bounded low-rate UI intents derived from SDL controls, never OS input.
use serde::{Deserialize, Serialize};
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NavCommand {
    Up,
    Down,
    Left,
    Right,
    Confirm,
    Back,
    Edit,
    Save,
    Sidebar,
    Menu,
    PreviousZone,
    NextZone,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NavEvent {
    pub serial: u64,
    pub command: NavCommand,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct UiBindings {
    pub buttons: [u8; 12],
    pub swap_sticks: bool,
    pub gesture: [u8; 2],
    pub start_pad: Option<[u8; 2]>,
    pub stop_pad: Option<[u8; 2]>,
    pub start_function: u8,
    pub stop_function: u8,
}
impl Default for UiBindings {
    fn default() -> Self {
        Self {
            buttons: [0, 1, 2, 3, 4, 6, 9, 10, 11, 12, 13, 14],
            swap_sticks: false,
            gesture: [4, 6],
            start_pad: None,
            stop_pad: None,
            start_function: 0,
            stop_function: 0,
        }
    }
}
/// Zero is an explicit unbinding. Never translate it to VK_DIVIDE (0x6f).
pub fn function_vk(key: u8) -> Option<i32> {
    (1..=12).contains(&key).then_some(0x6f + i32::from(key))
}

impl UiBindings {
    pub fn validate(&self) -> anyhow::Result<()> {
        anyhow::ensure!(
            self.start_function <= 12 && self.stop_function <= 12
                && (self.start_function == 0 || self.start_function != self.stop_function)
                && self.gesture[0] != self.gesture[1]
                && self.gesture.iter().chain(&self.buttons).all(|i| *i < 26)
                && self
                    .buttons
                    .iter()
                    .enumerate()
                    .all(|(i, v)| !self.buttons[..i].contains(v)),
            "Invalid UI shortcut bindings"
        );
        for pair in [self.start_pad, self.stop_pad].into_iter().flatten() {
            anyhow::ensure!(
                pair[0] != pair[1] && pair.iter().all(|&i| i < 26)
                    && crate::bindings::compatible_inputs(&pair.map(|i| crate::profile::BUTTONS[i as usize])),
                "Invalid mapping shortcut"
            );
            anyhow::ensure!(!pair.iter().all(|i| self.gesture.contains(i)), "快捷键已被占用");
        }
        let gesture = self
            .gesture
            .map(|i| crate::profile::BUTTONS[usize::from(i)]);
        anyhow::ensure!(
            crate::bindings::compatible_inputs(&gesture),
            "Invalid UI navigation chord"
        );
        Ok(())
    }
}
#[derive(Default)]
pub struct Navigation {
    pub bindings: UiBindings,
    pub serial: u64,
    pub events: Vec<NavEvent>,
    pub held: Vec<NavCommand>,
}
impl Navigation {
    pub fn reset(&mut self) {
        self.held.clear();
        self.events.clear();
    }
    pub fn update(&mut self, buttons: &[bool], axes: &[f32; 6], snapshot: bool) {
        use NavCommand::*;
        let mut held = vec![];
        for ((command, axis, sign), index) in [
            (Confirm, None, 0.),
            (Back, None, 0.),
            (Edit, None, 0.),
            (Save, None, 0.),
            (Sidebar, None, 0.),
            (Menu, None, 0.),
            (PreviousZone, None, 0.),
            (NextZone, None, 0.),
            (Up, Some(1), -1.),
            (Down, Some(1), 1.),
            (Left, Some(0), -1.),
            (Right, Some(0), 1.),
        ]
        .into_iter()
        .zip(self.bindings.buttons)
        {
            let threshold = if self.held.contains(&command) {
                0.35
            } else {
                0.65
            };
            let down = buttons.get(usize::from(index)).copied().unwrap_or(false)
                || axis
                    .map(|i| i + if self.bindings.swap_sticks { 2 } else { 0 })
                    .is_some_and(|i| axes[i].is_finite() && axes[i] * sign > threshold);
            if down {
                held.push(command);
                if !snapshot && !self.held.contains(&command) {
                    self.serial += 1;
                    self.events.push(NavEvent {
                        serial: self.serial,
                        command,
                    });
                }
            }
        }
        if self.events.len() > 48 {
            self.events.drain(..self.events.len() - 48);
        }
        self.held = held;
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn stop_shortcut_defaults_remaps_and_unbinds() {
        let mut keys: super::UiBindings = serde_json::from_str("{}").unwrap();
        assert_eq!(super::function_vk(keys.stop_function), None);
        keys.stop_function = 8;
        keys.start_function = 12;
        keys.validate().unwrap();
        assert_eq!(super::function_vk(keys.stop_function), Some(0x77));
        keys.start_function = 8;
        assert!(keys.validate().is_err());
        keys.start_function = 0;
        keys.stop_function = 0;
        keys.validate().unwrap();
        assert_eq!(super::function_vk(0), None);
        assert_eq!(serde_json::from_value::<super::UiBindings>(serde_json::to_value(&keys).unwrap()).unwrap(), keys);
        keys.stop_function = 13;
        assert!(keys.validate().is_err());
    }

    use super::*;
    #[test]
    fn fast_presses_survive_release_snapshots_do_not_replay_and_the_queue_is_bounded() {
        let mut nav = Navigation::default();
        let mut buttons = [false; 26];
        let axes = [0.; 6];
        buttons[0] = true;
        nav.update(&buttons, &axes, true);
        assert!(nav.events.is_empty());
        buttons[0] = false;
        nav.update(&buttons, &axes, false);
        for _ in 0..60 {
            buttons[0] = true;
            nav.update(&buttons, &axes, false);
            buttons[0] = false;
            nav.update(&buttons, &axes, false);
        }
        assert_eq!(nav.serial, 60);
        assert_eq!(nav.events.len(), 48);
        assert!(nav.held.is_empty());
        assert_eq!(nav.events.last().unwrap().command, NavCommand::Confirm);
        nav.reset();
        assert_eq!(nav.serial, 60);
        assert!(nav.events.is_empty());
    }
    #[test]
    fn customized_navigation_reassigns_buttons_and_both_stick_axes() {
        let mut nav = Navigation::default();
        nav.bindings.buttons.swap(0, 1);
        nav.bindings.swap_sticks = true;
        nav.update(&[false, true], &[1., 1., -1., -1., 0., 0.], false);
        assert_eq!(
            nav.held,
            vec![NavCommand::Confirm, NavCommand::Up, NavCommand::Left]
        );
        assert!(nav.bindings.validate().is_ok());
        nav.bindings.buttons[0] = nav.bindings.buttons[1];
        assert!(nav.bindings.validate().is_err());
    }

    #[test]
    fn stick_navigation_has_a_release_band_and_gyro_values_cannot_repeat_it() {
        let mut nav = Navigation::default();
        let mut axes = [0.; 6];
        axes[0] = 0.7;
        nav.update(&[], &axes, false);
        assert_eq!(nav.serial, 1);
        axes[0] = 0.5;
        nav.update(&[], &axes, false);
        assert_eq!(nav.serial, 1);
        assert_eq!(nav.held, vec![NavCommand::Right]);
        axes[0] = 0.3;
        nav.update(&[], &axes, false);
        assert!(nav.held.is_empty());
        axes[0] = -0.7;
        nav.update(&[], &axes, false);
        assert_eq!(nav.serial, 2);
        assert_eq!(nav.held, vec![NavCommand::Left]);
    }
}
