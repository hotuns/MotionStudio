use super::Runtime;
use anyhow::{ensure, Context, Result};
use motion_core::{
    engine::{axis_to_i16, Frame, PadState},
    protocol::{
        curve_turn_seconds, CalibrationButton, CalibrationSessionId, CurveProbePhase as Phase,
        CurveProbeStatus, CURVE_TARGETS,
    },
};
use std::time::{Duration, Instant};

const START: f32 = 0.25;
const RELEASE: f32 = 0.12;

#[derive(Clone, Copy)]
pub(super) struct CurveProbe {
    pub(super) status: CurveProbeStatus,
    // An edge owns the stick until neutral, even after the automatic stop.
    pending: Option<(u64, i16)>,
    armed: bool,
    right_x: i16,
    pub(super) deadline: Option<Instant>,
    aligning: bool,
}

impl CurveProbe {
    fn centered(x: f32, y: f32) -> bool {
        x.hypot(y) <= RELEASE
    }

    fn edge(&mut self, x: f32, y: f32, time: u64, snapshot: bool) -> Option<CalibrationButton> {
        let neutral = Self::centered(x, y);
        self.status.centered = neutral;
        if neutral || snapshot {
            self.pending = None;
            self.armed = neutral;
        } else if self.armed && x.abs() >= START && x.abs() >= y.abs() {
            self.armed = false;
            self.pending = Some((time, if x > 0. { 1 } else { -1 }));
            return Some(CalibrationButton::Stick { push: time });
        } else if self
            .pending
            .is_some_and(|(_, sign)| x * f32::from(sign) <= RELEASE)
        {
            self.pending = None;
        }
        None
    }
}

impl Runtime {
    pub(super) fn reserve_curve(&mut self, session_id: CalibrationSessionId) -> Result<()> {
        ensure!(
            self.gamepad_output_configured()
                && self.active_layers.is_empty()
                && self
                    .output
                    .as_ref()
                    .and_then(|o| o.gamepad_status())
                    .is_some_and(|p| p.connected),
            "请先连接虚拟手柄并启用映射。"
        );
        let engine = self.engine.as_ref().context("引擎未运行")?;
        ensure!(!engine.is_measuring(), "请先结束或取消当前转角测量");
        let mut seeds = [i16::MAX; CURVE_TARGETS.len()];
        for (i, &target) in CURVE_TARGETS.iter().enumerate().filter(|(_, p)| **p < 100) {
            let travel = engine
                .compensated_right_travel(f32::from(target) / 100.)
                .filter(|v| (0.0..=1.0).contains(v))
                .context("当前曲线无法计算推杆量，请检查补偿参数。")?;
            seeds[i] = axis_to_i16(travel).clamp(1, i16::MAX - 1);
        }
        self.clear_outputs_or_fault()?;
        let centered = CurveProbe::centered(self.status.axes[2], self.status.axes[3]);
        self.curve_probe = Some(CurveProbe {
            status: CurveProbeStatus {
                session_id,
                seeds,
                push: 0,
                phase: Phase::Ready,
                centered,
            },
            armed: centered,
            pending: None,
            right_x: 0,
            deadline: None,
            aligning: false,
        });
        Ok(())
    }

    pub(super) fn curve_axis(&mut self, time: u64, snapshot: bool) -> Result<()> {
        let [x, y] = [self.status.axes[2], self.status.axes[3]];
        let Some(probe) = &mut self.curve_probe else {
            return Ok(());
        };
        if probe.status.phase == Phase::Returning {
            return Ok(());
        }
        let snapshot = snapshot
            || self
                .calibration_controls
                .as_ref()
                .is_none_or(|c| time < c.armed_ns);
        if let Some(button) = probe.edge(x, y, time, snapshot) {
            let session_id = probe.status.session_id;
            return self.send_calibration_button(session_id, button);
        }
        if let Some(end) = probe.deadline {
            if x * f32::from(probe.right_x.signum()) <= RELEASE {
                self.finish_curve_probe(Instant::now() >= end)?;
            }
        }
        Ok(())
    }

    pub(super) fn start_curve_probe(
        &mut self,
        session_id: CalibrationSessionId,
        revision: u64,
        push: u64,
        percent: u8,
        travel: i16,
        laps: u8,
        align: bool,
    ) -> Result<()> {
        ensure!(
            CURVE_TARGETS.contains(&percent) && matches!(laps, 1 | 2) && travel > 0,
            "请检查试转档位和推杆量。"
        );
        ensure!(
            self.status.revision == revision
                && self.status.state == "running"
                && self.status.emitting
                && !self.resync_input
                && !self.status.binding_capture
                && self.connected_input().is_some()
                && self
                    .calibration_controls
                    .as_ref()
                    .is_some_and(|c| c.session_id == session_id)
                && self.active_layers.is_empty()
                && self
                    .output
                    .as_ref()
                    .and_then(|o| o.gamepad_status())
                    .is_some_and(|p| p.connected),
            "校准所用的映射已改变，请重新打开校准悬浮窗。"
        );
        let probe = self
            .curve_probe
            .as_mut()
            .filter(|p| p.status.session_id == session_id && p.deadline.is_none())
            .context("请先结束当前曲线校准。")?;
        // A short tap, a stale window command or a second request must never restart a trial.
        let Some((_, sign)) = probe.pending.filter(|(id, _)| *id == push) else {
            anyhow::bail!("请让右摇杆回中，再向左或向右推住。");
        };
        probe.pending = None;
        let engine = self.engine.as_ref().context("引擎未运行")?;
        let scale = engine.profile.gyro.stick_full_scale_dps;
        let (magnitude, duration) = if align {
            let slow = engine
                .compensated_right_travel((24. / scale).clamp(0.02, 0.2))
                .context("当前曲线无法计算推杆量，请检查补偿参数。")?;
            (axis_to_i16(slow).max(1), Duration::from_secs(12))
        } else {
            let magnitude = if percent == 100 { i16::MAX } else { travel };
            (
                magnitude,
                Duration::from_secs_f64(curve_turn_seconds(scale, percent, laps)),
            )
        };
        let right_x = sign * magnitude;
        if let Err(error) = self.emit_curve_frame(right_x) {
            self.fault(format!("输出已暂停：{error:#}"));
            return Err(error);
        }
        let probe = self.curve_probe.as_mut().unwrap();
        probe.status.phase = Phase::Turning;
        probe.status.push = push;
        probe.right_x = right_x;
        probe.aligning = align;
        probe.deadline = Some(Instant::now() + duration);
        Ok(())
    }

    fn emit_curve_frame(&mut self, right_x: i16) -> Result<()> {
        let output = self.output.as_mut().context("引擎未运行")?;
        output.apply(&Frame {
            pad: Some(PadState {
                right_x,
                ..Default::default()
            }),
            ..Default::default()
        })?;
        output.flush_output()
    }

    pub(super) fn curve_output_pass(&mut self) -> Result<()> {
        let Some(probe) = self.curve_probe else {
            return Ok(());
        };
        if probe.deadline.is_some_and(|end| Instant::now() >= end) {
            return self.finish_curve_probe(true);
        }
        // The probe owns output even while waiting for the next push or for
        // the stick to recenter. Keep publishing neutral frames so the live
        // writer can distinguish those waits from a stalled mapping thread.
        self.emit_curve_frame(probe.deadline.map_or(0, |_| probe.right_x))
    }

    pub(super) fn expire_curve_probe(&mut self) -> Result<()> {
        if let Some(probe) = self.curve_probe {
            if probe.status.phase == Phase::Returning
                && CurveProbe::centered(self.status.axes[2], self.status.axes[3])
            {
                self.curve_probe = None;
                self.begin_input_resync()?;
                self.publish_status();
            } else if probe.deadline.is_some_and(|end| Instant::now() >= end) {
                self.finish_curve_probe(true)?;
            }
        }
        Ok(())
    }

    pub(super) fn cancel_curve_probe(&mut self, session_id: CalibrationSessionId) -> Result<()> {
        if let Some(probe) = self
            .curve_probe
            .as_mut()
            .filter(|p| p.status.session_id == session_id)
        {
            probe.pending = None;
            if probe.deadline.is_some() {
                self.finish_curve_probe(false)?;
            }
        }
        Ok(())
    }

    pub(super) fn release_curve(&mut self, session_id: CalibrationSessionId) -> Result<()> {
        self.cancel_curve_probe(session_id)?;
        if let Some(probe) = self
            .curve_probe
            .as_mut()
            .filter(|p| p.status.session_id == session_id)
        {
            // Closing while held must not leak that deflection into the game.
            probe.status.phase = Phase::Returning;
            self.expire_curve_probe()?;
        }
        Ok(())
    }

    pub(super) fn interrupt_curve_probe(&mut self) {
        if let Some(probe) = &mut self.curve_probe {
            probe.pending = None;
            probe.armed = false;
            probe.status.centered = false;
            if probe.deadline.take().is_some() {
                probe.status.phase = Phase::Interrupted;
            }
        }
    }

    fn finish_curve_probe(&mut self, finished: bool) -> Result<()> {
        let Some(probe) = &mut self.curve_probe else {
            return Ok(());
        };
        probe.deadline = None;
        probe.status.phase = if finished && !probe.aligning {
            Phase::Finished
        } else {
            Phase::Interrupted
        };
        probe.right_x = 0;
        if let Err(error) = self.emit_curve_frame(0) {
            self.fault(format!("输出已暂停：{error:#}"));
            return Err(error);
        }
        self.publish_status();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stick_requires_a_fresh_horizontal_push_and_neutral_before_repeating() {
        let mut probe = CurveProbe {
            status: CurveProbeStatus {
                session_id: CalibrationSessionId::nil(),
                seeds: [0; CURVE_TARGETS.len()],
                push: 0,
                phase: Phase::Ready,
                centered: true,
            },
            armed: true,
            pending: None,
            right_x: 0,
            deadline: None,
            aligning: false,
        };
        assert_eq!(probe.edge(1., 0., 1, true), None);
        assert_eq!(probe.edge(0.8, 0., 2, false), None);
        assert_eq!(probe.edge(0., 0., 3, false), None);
        assert_eq!(probe.edge(0.3, 0.9, 4, false), None);
        assert!(!probe.status.centered);
        assert_eq!(
            probe.edge(-0.4, 0.1, 5, false),
            Some(CalibrationButton::Stick { push: 5 })
        );
        assert_eq!(probe.pending, Some((5, -1)));
        assert_eq!(probe.edge(-1., 0., 6, false), None);
        assert_eq!(probe.edge(1., 0., 7, false), None);
        assert_eq!(probe.pending, None);
        assert_eq!(probe.edge(0., 0., 8, false), None);
        assert_eq!(
            probe.edge(0.5, 0., 9, false),
            Some(CalibrationButton::Stick { push: 9 })
        );
        assert_eq!(probe.edge(0., 0., 10, false), None);
        assert_eq!(probe.pending, None);
    }

    #[test]
    fn trial_duration_is_independent_of_physical_and_virtual_travel() {
        assert_eq!(curve_turn_seconds(720., 10, 1), 5.);
        assert_eq!(curve_turn_seconds(720., 50, 1), 1.);
        assert_eq!(curve_turn_seconds(720., 90, 2), 360. * 2. / 648.);
    }
}
