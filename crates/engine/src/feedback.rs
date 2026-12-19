//! Session policy around original virtual feedback and selected-device output.
use anyhow::{ensure, Result};
use flexinput_core::Signal;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FeedbackDevice { Standard, DualSense, Flydigi }

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct FeedbackConfig {
    pub rumble_enabled: bool,
    pub rumble_gain: f32,
    pub lightbar_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flydigi_brightness: Option<u8>,
    #[serde(skip_serializing_if = "crate::haptics::flydigi::Config::is_off")]
    pub flydigi: crate::haptics::flydigi::Config,
    /// Opt-in, capability-checked APEX 6 Pro native grip waveform output.
    pub audio_haptics_enabled: bool,
    pub audio_haptics_gain: f32,
    pub haptic_tuning: crate::haptics::tuning::Tuning,
    pub left_trigger: crate::adaptive::Trigger,
    pub right_trigger: crate::adaptive::Trigger,
    /// Older profiles inferred the writer from the enabled features.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feedback_device: Option<FeedbackDevice>,
    pub dualsense_rumble: bool,
    pub dualsense_triggers: bool,
    pub dualsense_speaker: bool,
    pub dualsense_bt_haptics: bool,
}
impl Default for FeedbackConfig {
    fn default() -> Self {
        Self {
            rumble_enabled: true,
            rumble_gain: 1.,
            lightbar_enabled: true,
            flydigi_brightness: None,
            flydigi: Default::default(),
            audio_haptics_enabled: false,
            audio_haptics_gain: 1.,
            haptic_tuning: Default::default(),
            left_trigger: Default::default(),
            right_trigger: Default::default(),
            feedback_device: None,
            dualsense_rumble: true,
            dualsense_triggers: false,
            dualsense_speaker: false,
            dualsense_bt_haptics: false,
        }
    }
}
/// Physical feedback writer. Trigger-only hardware can coexist with SDL rumble.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum HardwareRoute {
    #[default]
    Sdl,
    DualSense { speaker: bool, grips: bool, triggers: bool },
    Flydigi { config: crate::haptics::flydigi::Config, grips: bool, pcm: bool },
}
impl HardwareRoute {
    pub fn flydigi_grips(self) -> bool {
        matches!(self, Self::Flydigi { grips: true, .. })
    }
}
impl FeedbackConfig {
    pub fn hardware_route(&self, target: crate::profile::GamepadTarget) -> HardwareRoute {
        let native = target == crate::profile::GamepadTarget::DualSense;
        // PCM is attached at sink creation. Its route must change even when the
        // four-coil mixer already owns the grips.
        let pcm = native && self.audio_haptics_enabled;
        let grips = pcm || self.flydigi.mix().is_some();
        if self.dualsense_native() {
            if native {
                HardwareRoute::DualSense { speaker: self.dualsense_speaker, grips: self.dualsense_bt_haptics, triggers: self.dualsense_triggers }
            } else { HardwareRoute::Sdl }
        } else if self.feedback_device == Some(FeedbackDevice::Standard) {
            HardwareRoute::Sdl
        } else if grips || self.flydigi.enabled() {
            HardwareRoute::Flydigi { config: self.flydigi, grips, pcm }
        } else {
            HardwareRoute::Sdl
        }
    }

    // Profiles shared by older Studio builds store individual native features separately.
    pub fn dualsense_native(&self) -> bool {
        self.feedback_device.map_or(
            self.dualsense_bt_haptics || self.dualsense_triggers || self.dualsense_speaker,
            |device| device == FeedbackDevice::DualSense,
        )
    }

    pub fn validate(&self) -> Result<()> {
        self.flydigi.validate()?;
        ensure!(self.flydigi_brightness.is_none_or(|v|v<=100),"Invalid Flydigi light limit");
        if self.feedback_device.is_none() && self.dualsense_native() {
            ensure!(!self.flydigi.enabled() && !self.audio_haptics_enabled, "请选择与实体手柄型号匹配的反馈模式");
        }
        self.left_trigger.validate()?;
        self.right_trigger.validate()?;
        ensure!(self.haptic_tuning.valid(), "Invalid haptic filter");
        ensure!(self.audio_haptics_gain.is_finite() && (0.0..=2.).contains(&self.audio_haptics_gain), "Audio haptics gain must be between 0 and 2");
        ensure!(
            self.rumble_gain.is_finite() && (0.0..=2.).contains(&self.rumble_gain),
            "震动强度必须在 0–2 之间"
        );
        Ok(())
    }
}

#[derive(Clone, Debug, Default)]
pub struct FeedbackFrame {
    pub speaker_test: Option<bool>,
    pub grip_updates: Vec<[u8; 4]>,
    pub trigger_updates: [Option<[u8; 11]>; 2],
    pub sequence: u64,
    pub rumble: [f32; 2],
    pub lightbar: Option<[f32; 3]>,
}
impl FeedbackFrame {
    pub fn filter_native_rumble(&mut self, enabled: bool, gain: f32) {
        if !enabled {
            self.grip_updates.clear();
            return;
        }
        for command in &mut self.grip_updates {
            for level in &mut command[2..] {
                *level = (f32::from(*level) * gain).round() as u8;
            }
        }
    }

    pub fn read(device: &mut dyn flexinput_virtual::VirtualDevice) -> Self {
        let pins = device.poll_outputs();
        let get = |pin| {
            pins.iter()
                .find(|p| p.0 == pin)
                .map(|p| p.1.as_float())
                .filter(|v| v.is_finite())
                .map(|v| v.clamp(0., 1.))
        };
        Self {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: device.feedback_sequence(),
            rumble: [
                get("rumble_strong").unwrap_or(0.),
                get("rumble_weak").unwrap_or(0.),
            ],
            lightbar: get("lightbar_r")
                .zip(get("lightbar_g"))
                .zip(get("lightbar_b"))
                .map(|((r, g), b)| [r, g, b]),
        }
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct FeedbackStatus {
    pub active: bool,
    pub awaiting_new_command: bool,
    pub rumble: [f32; 2],
    pub lightbar: Option<[f32; 3]>,
    pub forwarded: u64,
    #[serde(default)]
    pub haptics: Option<crate::haptics::HapticStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dualsense_warning: Option<AudioWarning>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AudioWarning {
    pub speaker: bool,
    pub grips: bool,
    pub reason: String,
}
#[derive(Default, Debug)]
pub struct FeedbackPlan {
    pub rumble: Option<[f32; 2]>,
    pub lightbar: Option<[f32; 3]>,
    pub clear_lightbar: bool,
}
impl FeedbackPlan {
    pub fn pins(&self) -> Vec<(&'static str, Signal)> {
        let mut pins = vec![];
        if let Some(values) = self.rumble {
            for (pin, value) in ["rumble_strong", "rumble_weak"].into_iter().zip(values) {
                pins.push((pin, Signal::Float(value)));
            }
        }
        if let Some(values) = self.lightbar {
            for (pin, value) in ["lightbar_r", "lightbar_g", "lightbar_b"]
                .into_iter()
                .zip(values)
            {
                pins.push((pin, Signal::Float(value)));
            }
        }
        pins
    }
}
pub struct FeedbackRouter {
    sequence: u64,
    blocked: bool,
    last_send: u64,
    last_config: FeedbackConfig,
    pub status: FeedbackStatus,
}
impl Default for FeedbackRouter {
    fn default() -> Self {
        Self {
            sequence: 0,
            blocked: true,
            last_send: 0,
            last_config: FeedbackConfig::default(),
            status: FeedbackStatus::default(),
        }
    }
}
impl FeedbackRouter {
    pub fn suspend(&mut self, sequence: u64, cfg: &FeedbackConfig) {
        self.sequence = sequence;
        self.blocked = true;
        self.status.active = false;
        self.status.awaiting_new_command = true;
        self.status.rumble = [0.; 2];
        self.status.lightbar = None;
        self.last_send = 0;
        self.last_config = cfg.clone();
    }
    pub fn tick(
        &mut self,
        frame: &FeedbackFrame,
        cfg: &FeedbackConfig,
        active: bool,
        now_ms: u64,
        grip_pcm: [f32; 2],
    ) -> FeedbackPlan {
        let mut plan = FeedbackPlan::default();
        let reenabled = (!self.last_config.rumble_enabled && cfg.rumble_enabled)
            || (!self.last_config.lightbar_enabled && cfg.lightbar_enabled);
        if !active || reenabled {
            self.sequence = frame.sequence;
            self.blocked = true;
        } else if frame.sequence != self.sequence {
            self.sequence = frame.sequence;
            self.blocked = false;
        }
        let open = active && !self.blocked;
        let rumble = if active && cfg.rumble_enabled {
            // HID and audio have independent clocks. PCM must neither require a
            // fresh HID command nor unblock suspended HID rumble or lights.
            std::array::from_fn(|side| {
                let hid = if open { frame.rumble[side] } else { 0. };
                (hid.max(grip_pcm[side]) * cfg.rumble_gain).clamp(0., 1.)
            })
        } else {
            [0.; 2]
        };
        if rumble != self.status.rumble
            || (rumble != [0.; 2] && now_ms.saturating_sub(self.last_send) >= 250)
        {
            plan.rumble = Some(rumble);
            self.last_send = now_ms;
        }
        let colour = if open && cfg.lightbar_enabled {
            frame.lightbar
        } else {
            None
        };
        if colour != self.status.lightbar {
            plan.lightbar = colour;
        }
        plan.clear_lightbar = !active || !cfg.lightbar_enabled;
        if plan.rumble.is_some() || plan.lightbar.is_some() {
            self.status.forwarded = self.status.forwarded.saturating_add(1);
        }
        self.status.active = active && (cfg.rumble_enabled || cfg.lightbar_enabled);
        self.status.awaiting_new_command = self.blocked && grip_pcm == [0.; 2];
        self.status.rumble = rumble;
        self.status.lightbar = colour;
        self.last_config = cfg.clone();
        plan
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_legacy_native_and_explicit_device_routes() {
        use crate::profile::GamepadTarget::{DualSense, None as NoPad};
        let mut cfg: FeedbackConfig = serde_json::from_str(r#"{"dualsense_triggers":true,"rumble_enabled":false}"#).unwrap();
        assert!(cfg.dualsense_rumble);
        assert_eq!(cfg.hardware_route(DualSense), HardwareRoute::DualSense { speaker:false, grips:false, triggers:true });
        cfg.feedback_device = Some(FeedbackDevice::DualSense);
        cfg.audio_haptics_enabled = true;
        cfg.validate().unwrap();
        cfg.dualsense_speaker = true;
        assert_eq!(cfg.hardware_route(NoPad), HardwareRoute::Sdl);
        assert_eq!(cfg.hardware_route(DualSense), HardwareRoute::DualSense { speaker:true, grips:false, triggers:true });
        assert_eq!(serde_json::to_value(&cfg).unwrap()["feedback_device"], "dual_sense");
        cfg.feedback_device = Some(FeedbackDevice::Standard);
        assert_eq!(cfg.hardware_route(DualSense), HardwareRoute::Sdl);
        cfg.feedback_device = Some(FeedbackDevice::Flydigi);
        assert!(cfg.hardware_route(DualSense).flydigi_grips());
        assert!(!cfg.rumble_enabled && cfg.dualsense_triggers && cfg.dualsense_speaker);
    }
    #[test]
    fn native_rumble_filter_preserves_order_and_other_channels() {
        let mut frame = FeedbackFrame { grip_updates: vec![[3,4,18,255],[0;4],[3,0,10,20]],
            speaker_test: Some(true), ..Default::default() };
        frame.filter_native_rumble(true, 1.5);
        assert_eq!(frame.grip_updates, [[3,4,27,255],[0;4],[3,0,15,30]]);
        frame.filter_native_rumble(false, 1.);
        assert!(frame.grip_updates.is_empty());
        assert_eq!(frame.speaker_test, Some(true));
    }
    #[test]
    fn grip_audio_can_start_and_stop_while_previous_hid_feedback_is_suspended() {
        let mut router = FeedbackRouter::default();
        let cfg = FeedbackConfig::default();
        let frame = FeedbackFrame {
            sequence: 9,
            rumble: [1., 0.],
            lightbar: Some([1.; 3]),
            ..Default::default()
        };
        router.suspend(frame.sequence, &cfg);
        let plan = router.tick(&frame, &cfg, true, 8, [0., 0.6]);
        assert_eq!(plan.rumble, Some([0., 0.6]));
        assert_eq!(plan.lightbar, None);
        assert_eq!(router.tick(&frame, &cfg, true, 16, [0.; 2]).rumble, Some([0.; 2]));
    }
    #[test]
    fn native_commands_at_the_same_level_resume_after_capture_but_old_levels_do_not() {
        let mut router = FeedbackRouter::default();
        let cfg = FeedbackConfig::default();
        let mut frame = FeedbackFrame {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: 1,
            rumble: [0.5, 1.],
            lightbar: Some([1., 0., 0.]),
        };
        assert_eq!(router.tick(&frame, &cfg, true, 10, [0.; 2]).rumble, Some([0.5, 1.]));
        router.suspend(1, &cfg);
        assert_eq!(router.tick(&frame, &cfg, true, 20, [0.; 2]).rumble, None);
        frame.sequence = 2;
        assert_eq!(router.tick(&frame, &cfg, true, 30, [0.; 2]).rumble, Some([0.5, 1.]));
    }
    #[test]
    fn disable_releases_motors_and_pending_led_without_replaying_on_enable() {
        let mut r = FeedbackRouter::default();
        let mut c = FeedbackConfig::default();
        let f = FeedbackFrame {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: 7,
            rumble: [1., 0.5],
            lightbar: Some([0., 1., 0.]),
        };
        r.tick(&f, &c, true, 0, [0.; 2]);
        c.rumble_enabled = false;
        c.lightbar_enabled = false;
        let plan = r.tick(&f, &c, true, 10, [0.; 2]);
        assert_eq!(plan.rumble, Some([0.; 2]));
        assert!(plan.clear_lightbar);
        c.rumble_enabled = true;
        assert_eq!(r.tick(&f, &c, true, 20, [0.; 2]).rumble, None);
        assert!(r.status.awaiting_new_command);
    }
    #[test]
    fn sustained_rumble_refresh_is_bounded_and_idle_polling_never_writes_motors() {
        let mut r = FeedbackRouter::default();
        let c = FeedbackConfig::default();
        let mut f = FeedbackFrame {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: 1,
            rumble: [1., 1.],
            lightbar: None,
        };
        assert!(r.tick(&f, &c, true, 0, [0.; 2]).rumble.is_some());
        for ms in 1..250 {
            assert!(r.tick(&f, &c, true, ms, [0.; 2]).rumble.is_none());
        }
        assert!(r.tick(&f, &c, true, 250, [0.; 2]).rumble.is_some());
        f.sequence += 1;
        f.rumble = [0.; 2];
        assert_eq!(r.tick(&f, &c, true, 251, [0.; 2]).rumble, Some([0.; 2]));
        for ms in 252..1000 {
            assert!(r.tick(&f, &c, true, ms, [0.; 2]).rumble.is_none());
        }
    }
    #[test]
    fn inactive_commands_form_the_baseline_and_gain_cannot_exceed_native_range() {
        let mut r = FeedbackRouter::default();
        let c = FeedbackConfig {
            rumble_gain: 2.,
            ..Default::default()
        };
        let mut f = FeedbackFrame {
            speaker_test: None,
            grip_updates: Vec::new(),
            trigger_updates: [None; 2],
            sequence: 2,
            rumble: [0.75, 0.2],
            lightbar: None,
        };
        assert!(r.tick(&f, &c, false, 0, [0.; 2]).rumble.is_none());
        assert!(r.tick(&f, &c, true, 10, [0.; 2]).rumble.is_none());
        f.sequence = 3;
        assert_eq!(r.tick(&f, &c, true, 20, [0.; 2]).rumble, Some([1., 0.4]));
    }
}
