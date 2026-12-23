use super::Runtime;
use anyhow::{ensure, Context, Result};
use motion_core::{
    engine::{axis_to_i16, Frame, PadState},
    protocol::{
        curve_turn_seconds, CalibrationButton, CalibrationSessionId, CurveProbePhase as Phase,
        CurveProbeStatus, LinearityTest, CURVE_SAMPLE_MS, CURVE_SCAN_LEVELS, CURVE_TARGETS,
    },
};
use std::time::{Duration, Instant};

const START: f32 = 0.25;
const RELEASE: f32 = 0.12;

#[derive(Clone, Copy)]
pub(super) struct ScanTarget {
    pub(super) hwnd: u64,
    pub(super) pid: u32,
    pub(super) expires_ms: u64,
}

impl ScanTarget {
    #[cfg(all(windows, not(test)))]
    fn focused(self) -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible,
        };
        let mut pid = 0;
        unsafe {
            let hwnd = GetForegroundWindow();
            !hwnd.is_null()
                && hwnd as u64 == self.hwnd
                && IsWindowVisible(hwnd) != 0
                && GetWindowThreadProcessId(hwnd, &mut pid) != 0
                && pid == self.pid
        }
    }

    #[cfg(all(not(windows), not(test)))]
    fn focused(self) -> bool {
        false
    }

    #[cfg(test)]
    fn focused(self) -> bool {
        self.hwnd == 1 && self.pid == 42
    }

    fn ready(self) -> bool {
        #[cfg(all(windows, not(test)))]
        let now = unsafe { windows_sys::Win32::System::SystemInformation::GetTickCount64() };
        #[cfg(any(not(windows), test))]
        let now = 1000;
        (1..=200).contains(&self.expires_ms.saturating_sub(now)) && self.focused()
    }
}

#[derive(Clone, Copy)]
struct Sweep {
    legs: [(i16, Duration); 2],
    repeats: u8,
    step: u8,
}

impl Sweep {
    fn new(
        test: LinearityTest,
        full_dps: f32,
        compensate: impl Fn(f32) -> Option<f32>,
    ) -> Result<Self> {
        let seconds = test.seconds(full_dps).context("请检查测试速度和次数。")?;
        let mut legs = [(0, Duration::ZERO); 2];
        for i in 0..2 {
            let speed = f32::from(test.speeds[i]) / 100.;
            let travel = if test.compensated {
                compensate(speed)
            } else {
                Some(speed)
            }
            .filter(|v| (0.0..=1.0).contains(v))
            .context("当前曲线无法计算推杆量，请检查补偿参数。")?;
            let sign = if (i == 0) != test.reverse { 1 } else { -1 };
            legs[i] = (
                sign * axis_to_i16(travel),
                Duration::from_secs_f64(seconds[i]),
            );
        }
        Ok(Self {
            legs,
            repeats: test.repeats,
            step: 0,
        })
    }

    // A neutral gap separates direction changes and consecutive rounds.
    fn next(&mut self) -> Option<(i16, Duration, u8)> {
        if self.step >= 4 * self.repeats - 1 {
            return None;
        }
        let (x, duration) = match self.step % 4 {
            0 => self.legs[0],
            2 => self.legs[1],
            _ => (0, Duration::from_millis(250)),
        };
        let round = self.step / 4 + 1;
        self.step += 1;
        Some((x, duration, round))
    }
}

#[derive(Clone, Copy)]
pub(super) struct CurveProbe {
    pub(super) status: CurveProbeStatus,
    // Automatic scans own both sticks, including the neutral time between samples.
    pub(super) scan: bool,
    pub(super) focus_check: Option<(ScanTarget, Instant)>,
    // An edge owns the stick until neutral, even after the automatic stop.
    pending: Option<(u64, i16)>,
    armed: bool,
    right_x: i16,
    pub(super) deadline: Option<Instant>,
    aligning: bool,
    sweep: Option<Sweep>,
}

impl CurveProbe {
    fn frame(phase: Phase, axes: &[f32; 6], right_x: i16, live: bool) -> Frame {
        // Read physical axes directly. The profile may send the left stick to
        // WASD, the mouse or the opposite stick. SDL Y is positive down.
        let pad = if live && phase != Phase::Returning {
            PadState {
                left_x: axis_to_i16(axes[0]),
                left_y: axis_to_i16(-axes[1]),
                right_x,
                ..Default::default()
            }
        } else {
            PadState::default()
        };
        Frame {
            pad: Some(pad),
            ..Default::default()
        }
    }

    fn centered(x: f32, y: f32) -> bool {
        x.hypot(y) <= RELEASE
    }

    fn sticks_centered(axes: &[f32; 6], scan: bool) -> bool {
        Self::centered(axes[2], axes[3]) && (!scan || Self::centered(axes[0], axes[1]))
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
    pub(super) fn reserve_curve(
        &mut self,
        session_id: CalibrationSessionId,
        scan: bool,
    ) -> Result<()> {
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
        let centered = CurveProbe::sticks_centered(&self.status.axes, scan);
        ensure!(!scan || centered, "请先松开当前输入并让摇杆回中。");
        let mut seeds = [i16::MAX; CURVE_TARGETS.len()];
        for (i, &target) in CURVE_TARGETS.iter().enumerate().filter(|(_, p)| **p < 100) {
            let travel = engine
                .compensated_right_travel(f32::from(target) / 100.)
                .filter(|v| (0.0..=1.0).contains(v))
                .context("当前曲线无法计算推杆量，请检查补偿参数。")?;
            seeds[i] = axis_to_i16(travel).clamp(1, i16::MAX - 1);
        }
        self.clear_outputs_or_fault()?;
        self.curve_probe = Some(CurveProbe {
            scan,
            focus_check: None,
            status: CurveProbeStatus {
                session_id,
                seeds,
                push: 0,
                phase: Phase::Ready,
                round: 0,
                centered,
            },
            armed: centered,
            pending: None,
            right_x: 0,
            deadline: None,
            aligning: false,
            sweep: None,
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
        if probe.scan {
            probe.status.centered = CurveProbe::sticks_centered(&self.status.axes, true);
            if !probe.status.centered && probe.status.phase != Phase::Interrupted {
                self.finish_curve_probe(false)?;
            }
            return Ok(());
        }
        let snapshot = snapshot
            || self
                .calibration_controls
                .as_ref()
                .is_none_or(|c| time < c.armed_ns);
        if probe.sweep.is_some() {
            probe.status.centered = CurveProbe::centered(x, y);
            return Ok(());
        }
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
        self.check_curve_session(session_id, revision)?;
        self.begin_manual_turn(session_id, push, percent, travel, laps, align)
    }

    fn check_curve_session(&self, session_id: CalibrationSessionId, revision: u64) -> Result<()> {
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
        Ok(())
    }

    pub(super) fn start_linearity_test(
        &mut self,
        session_id: CalibrationSessionId,
        revision: u64,
        push: u64,
        test: LinearityTest,
    ) -> Result<()> {
        self.check_curve_session(session_id, revision)?;
        let engine = self.engine.as_ref().context("引擎未运行")?;
        let sweep = Sweep::new(test, engine.profile.gyro.stick_full_scale_dps, |speed| {
            engine.compensated_right_travel(speed)
        })?;
        let probe = self
            .curve_probe
            .as_mut()
            .filter(|p| {
                p.status.session_id == session_id
                    && !p.scan
                    && p.deadline.is_none()
                    && p.status.phase != Phase::Returning
                    && p.status.centered
                    && push > p.status.push
            })
            .context("请让右摇杆回中后再开始测试。")?;
        probe.pending = None;
        probe.aligning = false;
        probe.status.push = push;
        probe.status.phase = Phase::Turning;
        probe.sweep = Some(sweep);
        self.advance_curve_probe()
    }

    pub(super) fn start_curve_sample(
        &mut self,
        session_id: CalibrationSessionId,
        revision: u64,
        push: u64,
        percent: u8,
        travel: Option<f32>,
        reverse: bool,
        target: ScanTarget,
    ) -> Result<()> {
        self.check_curve_session(session_id, revision)?;
        let travel = travel.unwrap_or_else(|| f32::from(percent) / 100.);
        ensure!(
            CURVE_SCAN_LEVELS.contains(&percent) && (0.0..=1.0).contains(&travel),
            "请检查试转档位和推杆量。"
        );
        let probe = self
            .curve_probe
            .as_mut()
            .filter(|p| {
                p.scan
                    && p.status.session_id == session_id
                    && push > p.status.push
                    && matches!(p.status.phase, Phase::Ready | Phase::Finished)
                    && p.status.centered
            })
            .context("校准所用的映射已改变，请重新打开校准悬浮窗。")?;
        ensure!(
            target.ready(),
            "校准所用的映射已改变，请重新打开校准悬浮窗。"
        );
        probe.focus_check = Some((target, Instant::now()));
        probe.status.push = push;
        probe.status.phase = Phase::Turning;
        // The capture worker cannot extend or queue a turn. The normal engine
        // deadline finishes this raw deflection even if frame capture stalls.
        let x = axis_to_i16(if reverse { -travel } else { travel });
        self.emit_curve_leg(x, Duration::from_millis(CURVE_SAMPLE_MS), 1)
    }

    fn advance_curve_probe(&mut self) -> Result<()> {
        let Some((x, duration, round)) = self
            .curve_probe
            .as_mut()
            .and_then(|probe| probe.sweep.as_mut())
            .and_then(Sweep::next)
        else {
            return self.finish_curve_probe(true);
        };
        self.emit_curve_leg(x, duration, round)
    }

    fn emit_curve_leg(&mut self, x: i16, duration: Duration, round: u8) -> Result<()> {
        if let Err(error) = self.emit_curve_frame(x) {
            self.fault(format!("输出已暂停：{error:#}"));
            return Err(error);
        }
        let probe = self.curve_probe.as_mut().unwrap();
        probe.right_x = x;
        probe.deadline = Some(Instant::now() + duration);
        if probe.status.round != round {
            probe.status.round = round;
            self.publish_status();
        }
        Ok(())
    }

    fn begin_manual_turn(
        &mut self,
        session_id: CalibrationSessionId,
        push: u64,
        percent: u8,
        travel: i16,
        laps: u8,
        align: bool,
    ) -> Result<()> {
        let probe = self
            .curve_probe
            .as_mut()
            .filter(|p| !p.scan && p.status.session_id == session_id && p.deadline.is_none())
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
        let probe = self.curve_probe.context("Missing curve probe")?;
        let live = self.status.emitting
            && self.status.state == "running"
            && !self.resync_input
            && !self.status.binding_capture
            && self.connected_input().is_some();
        let axes = if probe.scan {
            &[0.; 6]
        } else {
            &self.status.axes
        };
        let frame = CurveProbe::frame(probe.status.phase, axes, right_x, live);
        let output = self.output.as_mut().context("引擎未运行")?;
        output.apply(&frame)?;
        output.flush_output()
    }

    pub(super) fn curve_output_pass(&mut self) -> Result<()> {
        let Some(probe) = self.curve_probe else {
            return Ok(());
        };
        if probe.deadline.is_some_and(|end| Instant::now() >= end) {
            return self.advance_curve_probe();
        }
        // Keep the left stick live during manual calibration only.
        self.emit_curve_frame(probe.deadline.map_or(0, |_| probe.right_x))
    }

    pub(super) fn expire_curve_probe(&mut self) -> Result<()> {
        if let Some((target, last)) = self
            .curve_probe
            .as_mut()
            .and_then(|p| p.focus_check.as_mut())
        {
            if last.elapsed() >= Duration::from_millis(15) {
                if !target.focused() {
                    return self.finish_curve_probe(false);
                }
                *last = Instant::now();
            }
        }
        if let Some(probe) = self.curve_probe {
            if probe.status.phase == Phase::Returning
                && CurveProbe::sticks_centered(&self.status.axes, probe.scan)
            {
                self.curve_probe = None;
                self.begin_input_resync()?;
                self.publish_status();
            } else if probe.deadline.is_some_and(|end| Instant::now() >= end) {
                self.advance_curve_probe()?;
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
            if probe.deadline.is_some() || (probe.scan && probe.status.phase != Phase::Returning) {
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
            if let Err(error) = self.emit_curve_frame(0) {
                self.fault(format!("输出已暂停：{error:#}"));
                return Err(error);
            }
            self.expire_curve_probe()?;
        }
        Ok(())
    }

    pub(super) fn interrupt_curve_probe(&mut self) {
        if let Some(probe) = &mut self.curve_probe {
            probe.pending = None;
            probe.armed = false;
            probe.sweep = None;
            probe.focus_check = None;
            probe.status.centered = false;
            if probe.deadline.take().is_some()
                || (probe.scan && probe.status.phase != Phase::Returning)
            {
                probe.status.phase = Phase::Interrupted;
            }
        }
    }

    fn finish_curve_probe(&mut self, finished: bool) -> Result<()> {
        let Some(probe) = &mut self.curve_probe else {
            return Ok(());
        };
        probe.deadline = None;
        probe.focus_check = None;
        probe.sweep = None;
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
    fn physical_left_stick_stays_live_without_leaking_other_inputs() {
        let axes = [-1., -0.5, 0.9, 1., 1., 1.];
        for phase in [
            Phase::Ready,
            Phase::Turning,
            Phase::Finished,
            Phase::Interrupted,
        ] {
            let right_x = if phase == Phase::Turning { -8221 } else { 0 };
            let frame = CurveProbe::frame(phase, &axes, right_x, true);
            assert_eq!(
                frame.pad,
                Some(PadState {
                    left_x: i16::MIN,
                    left_y: 16384,
                    right_x,
                    ..Default::default()
                })
            );
            assert!(frame.held.is_empty());
            assert_eq!(frame.mouse_delta, [0.; 2]);
            assert_eq!(frame.scroll, [0; 2]);
        }
        let down = CurveProbe::frame(Phase::Ready, &[1., 1., 0., 0., 0., 0.], 0, true);
        assert_eq!(
            down.pad,
            Some(PadState {
                left_x: i16::MAX,
                left_y: i16::MIN,
                ..Default::default()
            })
        );
        for (phase, live) in [(Phase::Returning, true), (Phase::Turning, false)] {
            assert_eq!(
                CurveProbe::frame(phase, &axes, 8221, live).pad,
                Some(PadState::default())
            );
        }
        assert_eq!(
            CurveProbe::frame(Phase::Ready, &[0.; 6], 0, true).pad,
            Some(PadState::default())
        );
    }

    #[test]
    fn sweep_is_balanced_and_has_no_extra_leg() {
        for speeds in [[20, 10], [60, 30], [90, 30], [50, 50], [10, 100], [72, 39]] {
            for repeats in [1, 3, 5] {
                for scale in [30., 360., 1440.] {
                    let test = LinearityTest {
                        speeds,
                        repeats,
                        reverse: false,
                        compensated: false,
                    };
                    let mut s = Sweep::new(test, scale, |_| panic!("raw mode")).unwrap();
                    for i in 1..=repeats {
                        if i > 1 {
                            assert_eq!(s.next().unwrap().0, 0);
                        }
                        let (a, t, r) = s.next().unwrap();
                        assert_eq!(r, i);
                        assert_eq!(s.next().unwrap().0, 0);
                        let (b, u, r) = s.next().unwrap();
                        assert!(a > 0 && b < 0 && r == i);
                        assert!(
                            (t.as_secs_f64() * f64::from(speeds[0])
                                - u.as_secs_f64() * f64::from(speeds[1]))
                            .abs()
                                < 1e-6
                        );
                    }
                    assert!(s.next().is_none());
                }
            }
        }
    }

    #[test]
    fn sweep_compensates_each_leg_and_reverses_both_signs() {
        let test = LinearityTest {
            speeds: [64, 25],
            repeats: 1,
            reverse: true,
            compensated: true,
        };
        let mut s = Sweep::new(test, 360., |x| Some(x.sqrt())).unwrap();
        assert_eq!(s.next().unwrap().0, -axis_to_i16(0.8));
        s.next();
        assert_eq!(s.next().unwrap().0, axis_to_i16(0.5));
        assert!(Sweep::new(test, 360., |_| None).is_err());
        assert!(LinearityTest { repeats: 2, ..test }.seconds(360.).is_none());
        assert!(LinearityTest {
            speeds: [0, 25],
            ..test
        }
        .seconds(360.)
        .is_none());
    }

    #[test]
    fn stick_requires_a_fresh_horizontal_push_and_neutral_before_repeating() {
        let mut probe = CurveProbe {
            scan: false,
            focus_check: None,
            status: CurveProbeStatus {
                session_id: CalibrationSessionId::nil(),
                seeds: [0; CURVE_TARGETS.len()],
                push: 0,
                phase: Phase::Ready,
                round: 0,
                centered: true,
            },
            armed: true,
            pending: None,
            right_x: 0,
            deadline: None,
            aligning: false,
            sweep: None,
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
