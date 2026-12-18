use super::*;
use motion_core::haptics::{
    flydigi::{Config, Preview, Report},
    Session,
};

pub(super) struct Trial {
    session: u64,
    revision: u64,
    deadline: Instant,
    effect: Preview,
    worker: Session,
}
impl Runtime {
    pub(super) fn end_flydigi(&mut self) -> Result<()> {
        if let Some(mut trial) = self.flydigi.take() {
            let result = trial.worker.stop();
            if let Some(r) = &mut self.status.flydigi {
                r.active = false;
                if let Err(e) = &result {
                    r.error = Some(format!("{e:#}"));
                }
            }
            result?;
        }
        Ok(())
    }
    pub(super) fn flydigi_preview(
        &mut self,
        id: u32,
        revision: u64,
        session: u64,
        begin: bool,
        preview: Option<Preview>,
    ) -> Result<()> {
        let owner = self
            .flydigi
            .as_ref()
            .is_some_and(|p| p.session == session && p.revision == revision);
        let Some(effect) = preview else {
            if owner {
                self.end_flydigi()?;
            }
            return Ok(());
        };
        let device = self
            .connected_input()
            .context("Flydigi controller disconnected")?
            .clone();
        anyhow::ensure!(
            device.id == id
                && (device.vendor == 0x37d7 || (device.vendor, device.product) == (0x04b4, 0x2412))
                && device.origin != InputOrigin::Virtual
                && self.status.revision == revision
                && self.status.state == "observing"
                && !self.status.emitting
                && !self.status.ui_navigation
                && !self.output_paused()
                && self.haptics.is_none()
                && self.bt_audio.is_none()
                && self.training.is_none()
                && self.curve_probe.is_none()
                && self.engine.as_ref().is_some_and(|e| !e.is_measuring()),
            "Flydigi preview requires the selected controller in observation mode"
        );
        let config = match effect {
            Preview::Force { apex4, triggers } => {
                if apex4 {
                    Config::Apex4 { triggers }
                } else {
                    Config::Apex5 { triggers }
                }
            }
            _ => Config::Off,
        };
        config.validate()?;
        let deadline = Instant::now() + Duration::from_millis(1500);
        if !begin {
            let p = self
                .flydigi
                .as_mut()
                .filter(|p| {
                    owner
                        && p.deadline > Instant::now()
                        && matches!(
                            (p.effect, effect),
                            (Preview::Force { .. }, Preview::Force { .. })
                        )
                })
                .context("Flydigi preview expired")?;
            p.deadline = deadline;
            p.effect = effect;
            p.worker.bus.controls(config, [0.; 2]);
            return Ok(());
        }
        self.end_flydigi()?;
        let capture = self.sdl.as_ref().context("SDL unavailable")?;
        let factory = capture.haptic_factory(&device)?;
        let grips = matches!(
            effect,
            Preview::Test {
                motor: motion_core::haptics::flydigi::Motor::LeftGrip
                    | motion_core::haptics::flydigi::Motor::RightGrip
            }
        );
        let worker = Session::open(factory, self.native_uid.clone(), config, grips, Some(effect))?;
        self.status.flydigi = Some(Report {
            session,
            model: None,
            error: None,
            active: true,
            completed: false,
        });
        self.flydigi = Some(Trial {
            session,
            revision,
            deadline: if matches!(effect, Preview::Force { .. }) {
                deadline
            } else {
                Instant::now() + Duration::from_secs(10)
            },
            effect,
            worker,
        });
        Ok(())
    }
    pub(super) fn tick_flydigi(&mut self) {
        let Some(p) = self.flydigi.as_ref() else {
            return;
        };
        let status = p.worker.bus.status();
        if let Some(r) = &mut self.status.flydigi {
            if !status.route.is_empty() {
                r.model = Some(
                    if matches!(status.route.as_str(), "apex4" | "apex5") {
                        status.route.as_str()
                    } else {
                        "apex6"
                    }
                    .into(),
                );
            }
            r.completed = matches!(p.effect, Preview::Test { .. }) && status.sent_packets >= 48;
            r.error = status.error.clone();
            if r.error.is_none() && p.deadline <= Instant::now() {
                r.error = Some("Flydigi preview timed out".into());
            }
        }
        if status.error.is_some()
            || status.state == "stopped"
            || p.deadline <= Instant::now()
            || self.status.revision != p.revision
            || self.status.state != "observing"
            || self.status.ui_navigation
            || self.output_paused()
            || self.connected_input().is_none()
            || (matches!(p.effect, Preview::Test { .. }) && status.sent_packets >= 48)
        {
            // Restoration failures are surfaced through Report, including failed detection.
            let _ = self.end_flydigi();
        } else {
            if let Preview::Force { apex4, triggers } = p.effect {
                let cfg = if apex4 {
                    Config::Apex4 { triggers }
                } else {
                    Config::Apex5 { triggers }
                };
                p.worker
                    .bus
                    .controls(cfg, [self.status.axes[4], self.status.axes[5]]);
            }
            p.worker.bus.update(true, 1., [0.; 2]);
        }
    }
}
