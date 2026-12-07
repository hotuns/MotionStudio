use super::{CalibrationAction as Action, CalibrationButton as Button};
use motion_core::{
    bezier::CurveModel,
    profile::Gyro,
    protocol::{curve_turn_seconds, Command, CurveProbePhase, CurveProbeStatus, CURVE_TARGETS},
    stick_response::{ResponsePoint, RightStickCurve},
};
use std::sync::Arc;
use uuid::Uuid;

const FULL: usize = CURVE_TARGETS.len() - 1;
const GUIDE: [usize; 3] = [0, 2, 4]; // 10%, 50%, 90%. Other points are optional.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum CurvePhase {
    Ready,
    Turning(u64),
    Feedback,
    Interrupted,
    Review,
}

pub(super) struct CurveView {
    pub target: u8,
    pub travel: f32,
    pub laps: u8,
    pub seconds: f64,
    pub phase: CurvePhase,
    pub aligning: bool,
    pub centered: bool,
    pub confirmed: Vec<(u8, f32)>,
    pub preview: Vec<ResponsePoint>,
    pub can_save: bool,
}

#[derive(Clone, Copy, Default)]
struct Step {
    seed: i16,
    travel: i16,
    low: i16,
    high: i16,
    confirmed: bool,
}

impl Step {
    fn midpoint(&self) -> i16 {
        self.low + (self.high - self.low) / 2
    }
}

#[derive(Clone)]
pub(super) struct CurveDraft {
    original: Option<Arc<RightStickCurve>>,
    power: [f32; 3],
    scale: f32,
    steps: [Step; CURVE_TARGETS.len()],
    index: usize,
    laps: u8,
    aligning: bool,
    centered: bool,
    phase: CurvePhase,
}

impl CurveDraft {
    pub fn new(g: &Gyro) -> Self {
        let r = &g.jsm_response;
        Self {
            original: g.right_stick_curve.clone().map(Arc::new),
            power: [
                r.right_undeadzone_inner,
                r.right_undeadzone_outer,
                r.right_unpower,
            ],
            scale: g.stick_full_scale_dps,
            steps: [Step::default(); CURVE_TARGETS.len()],
            index: 0,
            laps: 1,
            aligning: false,
            centered: false,
            phase: CurvePhase::Ready,
        }
    }

    pub fn unchanged(&self, g: &Gyro) -> bool {
        let r = &g.jsm_response;
        self.original.as_deref() == g.right_stick_curve.as_ref()
            && self.scale == g.stick_full_scale_dps
            && self.power
                == [
                    r.right_undeadzone_inner,
                    r.right_undeadzone_outer,
                    r.right_unpower,
                ]
    }

    fn target(&self) -> u8 {
        CURVE_TARGETS[self.index]
    }

    fn complete(&self) -> bool {
        GUIDE.iter().all(|&i| self.steps[i].confirmed)
    }

    // Reserve at least one axis code per intervening target. Recalibrating
    // one point cannot move or invalidate a previously confirmed neighbour.
    fn limits(&self, i: usize) -> (i16, i16) {
        let low = (0..i)
            .rev()
            .find(|&j| self.steps[j].confirmed)
            .map_or(i as i16 + 1, |j| self.steps[j].travel + (i - j) as i16);
        let high = (i + 1..FULL)
            .find(|&j| self.steps[j].confirmed)
            .map_or(i16::MAX - (FULL - i) as i16, |j| {
                self.steps[j].travel - (j - i) as i16
            });
        (low, high)
    }

    fn reset_step(&mut self, i: usize) {
        let (low, high) = self.limits(i);
        let seed = self.steps[i].seed;
        let mut step = Step {
            seed,
            travel: seed,
            low,
            high,
            confirmed: false,
        };
        if !(low..=high).contains(&seed) {
            step.travel = step.midpoint();
        }
        self.steps[i] = step;
    }

    fn tune(&mut self, short: bool) -> Result<(), String> {
        let mut step = self.steps[self.index];
        let (low, high) = self.limits(self.index);
        step.low = step.low.max(low);
        step.high = step.high.min(high);
        if short {
            step.low = step.travel + 1;
        } else {
            step.high = step.travel - 1;
        }
        if step.low > step.high {
            return Err("本档已到调整边界，请重置本档或复查相邻档位。".into());
        }
        // At 10% a jump straight to 55% could add several whole turns,
        // making the final position alone a misleading cue. Bound large steps.
        let delta = (step.travel / 3).max(328);
        step.travel = step.midpoint().clamp(
            step.travel.saturating_sub(delta),
            step.travel.saturating_add(delta),
        );
        step.confirmed = false;
        self.steps[self.index] = step;
        self.phase = CurvePhase::Ready;
        Ok(())
    }

    fn confirm(&mut self) {
        self.steps[self.index].confirmed = true;
        for i in 0..FULL {
            if self.steps[i].confirmed {
                continue;
            }
            let (low, high) = self.limits(i);
            let step = &mut self.steps[i];
            if !(low..=high).contains(&step.travel) {
                self.reset_step(i);
            } else {
                step.low = step.low.max(low);
                step.high = step.high.min(high);
            }
        }
        if let Some(i) = GUIDE.into_iter().find(|&i| !self.steps[i].confirmed) {
            self.index = i;
        }
        self.phase = CurvePhase::Ready;
    }

    pub fn observe(&mut self, id: Uuid, probe: Option<&CurveProbeStatus>) {
        let Some(probe) = probe.filter(|p| p.session_id == id) else {
            return;
        };
        self.centered = probe.centered;
        if self.steps[FULL].seed == 0 {
            for (i, &seed) in probe.seeds.iter().enumerate() {
                self.steps[i].seed = seed;
                self.reset_step(i);
            }
        }
        if self.phase != CurvePhase::Turning(probe.push) {
            return;
        }
        match probe.phase {
            CurveProbePhase::Finished => self.phase = CurvePhase::Feedback,
            CurveProbePhase::Interrupted if self.aligning => self.phase = CurvePhase::Ready,
            CurveProbePhase::Interrupted => self.phase = CurvePhase::Interrupted,
            _ => return,
        }
        self.aligning = false;
    }

    pub fn view(&self) -> CurveView {
        let percent = |value: i16| f32::from(value) * 100. / f32::from(i16::MAX);
        CurveView {
            target: self.target(),
            travel: percent(self.steps[self.index].travel),
            laps: self.laps,
            seconds: curve_turn_seconds(self.scale, self.target(), self.laps),
            phase: self.phase,
            centered: self.centered,
            aligning: self.aligning,
            confirmed: self
                .steps
                .iter()
                .zip(CURVE_TARGETS)
                .filter_map(|(s, t)| s.confirmed.then_some((t, percent(s.travel))))
                .collect(),
            can_save: self.complete(),
            preview: if self.phase == CurvePhase::Review {
                self.response_points()
            } else {
                Vec::new()
            },
        }
    }

    pub fn pad_action(&self, button: Button) -> Option<Action> {
        use Action::*;
        if self.phase == CurvePhase::Review {
            return match button {
                Button::Measure if self.centered => Some(Apply),
                Button::Back => Some(CurveReturn),
                _ => None,
            };
        }
        if matches!(self.phase, CurvePhase::Turning(_)) {
            return (button == Button::Back).then_some(CurveCancel);
        }
        if let Button::Stick { push } = button {
            return (self.steps[FULL].seed > 0).then_some(CurveStart { push });
        }
        if button == Button::Back {
            return Some(Close);
        }
        if !self.centered {
            return None;
        }
        if button == Button::Mode {
            return Some(CurveAlign);
        }
        if self.aligning {
            return None;
        }
        let judge = self.phase == CurvePhase::Feedback && self.index != FULL;
        match button {
            Button::Less if judge => Some(CurveShort),
            Button::More if judge => Some(CurveOver),
            Button::Measure if judge => Some(CurveConfirm),
            Button::Apply if self.complete() => Some(CurveReview),
            Button::Prev => Some(CurvePrev),
            Button::Next => Some(CurveNext),
            Button::Laps => Some(CurveLaps),
            Button::Reset if self.index != FULL => Some(CurveReset),
            _ => None,
        }
    }

    pub fn perform(
        &mut self,
        action: Action,
        client: &crate::client::Client,
        session_id: Uuid,
        revision: u64,
    ) -> Result<(), String> {
        use Action::*;
        if !matches!(action, CurveStart { .. })
            && !super::PAD_BUTTONS
                .iter()
                .any(|button| self.pad_action(*button) == Some(action))
        {
            return Ok(());
        }
        match action {
            CurveStart { push } => {
                if self.pad_action(Button::Stick { push }) != Some(action) {
                    return Ok(());
                }
                if let Err(error) = client.request(Command::StartCurveProbe {
                    session_id,
                    expected_revision: revision,
                    push,
                    percent: self.target(),
                    travel: self.steps[self.index].travel,
                    laps: self.laps,
                    align: self.aligning,
                }) {
                    let _ = client.request(Command::CancelCurveProbe { session_id });
                    return Err(error);
                }
                self.phase = CurvePhase::Turning(push);
            }
            CurveCancel => client.request(Command::CancelCurveProbe { session_id })?,
            CurveShort | CurveOver => self.tune(action == CurveShort)?,
            CurveConfirm => self.confirm(),
            CurveReview => self.phase = CurvePhase::Review,
            CurveReturn => self.phase = CurvePhase::Ready,
            CurvePrev | CurveNext => {
                let n = self.steps.len();
                self.index = (self.index + if action == CurveNext { 1 } else { n - 1 }) % n;
                self.phase = CurvePhase::Ready;
            }
            CurveAlign => {
                self.aligning = !self.aligning;
                self.phase = CurvePhase::Ready;
            }
            CurveLaps => {
                self.laps = 3 - self.laps;
                self.phase = CurvePhase::Ready;
            }
            CurveReset => {
                self.reset_step(self.index);
                self.phase = CurvePhase::Ready;
            }
            _ => unreachable!(),
        }
        Ok(())
    }

    fn response_points(&self) -> Vec<ResponsePoint> {
        let mut points = vec![ResponsePoint(0., 0., 1.)];
        for (step, target) in self
            .steps
            .iter()
            .zip(CURVE_TARGETS)
            .filter(|(s, _)| s.confirmed)
        {
            points.push(ResponsePoint(
                f32::from(step.travel) / f32::from(i16::MAX),
                f32::from(target) / 100.,
                1.,
            ));
        }
        points.push(ResponsePoint(1., 1., 1.));
        // Keep known deadzones if they still fit outside the calibrated range.
        let (inner, outer) = match self.original.as_deref().filter(|c| c.enabled) {
            Some(c) if c.model == CurveModel::Points => (
                c.points
                    .iter()
                    .rev()
                    .find(|p| p.1 == 0.)
                    .map_or(0., |p| p.0),
                c.points.iter().find(|p| p.1 == 1.).map_or(1., |p| p.0),
            ),
            Some(_) => (0., 1.),
            None => (self.power[0], 1. - self.power[1]),
        };
        if inner > 0. && inner < points[1].0 {
            points.insert(1, ResponsePoint(inner, 0., 1.));
        }
        if outer < 1. && outer > points[points.len() - 2].0 {
            points.insert(points.len() - 1, ResponsePoint(outer, 1., 1.));
        }
        points
    }

    pub fn fitted(&self) -> Result<RightStickCurve, String> {
        if !self.complete() || !self.centered || self.phase != CurvePhase::Review {
            return Err("请先确认 10%、50%、90% 三档，再预览并保存曲线。".into());
        }
        let curve = RightStickCurve {
            enabled: true,
            points: self.response_points(),
            model: CurveModel::Points,
            ..self.original.as_deref().cloned().unwrap_or_default()
        };
        curve.validate().map_err(super::text)?;
        Ok(curve)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready() -> (CurveDraft, CurveProbeStatus) {
        let status = CurveProbeStatus {
            session_id: Uuid::new_v4(),
            seeds: [3277, 8192, 16384, 24575, 29490, i16::MAX],
            push: 0,
            centered: true,
            phase: CurveProbePhase::Ready,
        };
        let mut draft = CurveDraft::new(&Gyro::default());
        draft.observe(status.session_id, Some(&status));
        (draft, status)
    }

    #[test]
    fn only_a_completed_matching_turn_can_be_judged_after_release() {
        let (mut d, mut s) = ready();
        d.phase = CurvePhase::Turning(42);
        s.phase = CurveProbePhase::Finished;
        d.observe(s.session_id, Some(&s));
        assert_eq!(d.phase, CurvePhase::Turning(42));
        s.push = 42;
        s.phase = CurveProbePhase::Interrupted;
        d.observe(s.session_id, Some(&s));
        assert_eq!(d.phase, CurvePhase::Interrupted);
        assert!(d.pad_action(Button::Measure).is_none());
        d.phase = CurvePhase::Turning(43);
        s.push = 43;
        s.phase = CurveProbePhase::Finished;
        s.centered = false;
        d.observe(s.session_id, Some(&s));
        assert!(d.pad_action(Button::Measure).is_none());
        s.centered = true;
        d.observe(s.session_id, Some(&s));
        assert!(matches!(
            d.pad_action(Button::Measure),
            Some(Action::CurveConfirm)
        ));
        assert!(matches!(
            d.pad_action(Button::Less),
            Some(Action::CurveShort)
        ));
        assert!(matches!(
            d.pad_action(Button::More),
            Some(Action::CurveOver)
        ));
    }

    #[test]
    fn adjustments_bracket_the_target_and_preserve_confirmed_neighbors() {
        let (mut d, _) = ready();
        let first = d.steps[0].travel;
        d.tune(true).unwrap();
        let higher = d.steps[0].travel;
        assert!(higher > first && higher < 2 * first);
        d.tune(false).unwrap();
        assert!((first + 1..higher).contains(&d.steps[0].travel));
        d.confirm();
        d.confirm();
        d.confirm();
        d.index = 0;
        d.reset_step(0);
        let middle = d.steps[2].travel;
        while d.tune(true).is_ok() {}
        assert!(d.steps[0].travel < middle - 1);
        assert_eq!(d.steps[2].travel, middle);
        assert!(!d.complete());
    }

    #[test]
    fn review_requires_all_three_targets_and_only_saves_confirmed_points() {
        let (mut d, _) = ready();
        d.original = Some(Arc::new(RightStickCurve {
            enabled: true,
            linearize_gyro: false,
            linearize_stick: true,
            ..Default::default()
        }));
        for target in [10, 50, 90] {
            assert_eq!(d.target(), target);
            assert!(d.fitted().is_err());
            d.confirm();
        }
        assert!(matches!(
            d.pad_action(Button::Apply),
            Some(Action::CurveReview)
        ));
        assert!(d.fitted().is_err());
        d.phase = CurvePhase::Review;
        let result = d.fitted().unwrap();
        assert_eq!(d.view().preview, result.points);
        assert!(result.enabled && result.linearize_stick && !result.linearize_gyro);
        assert_eq!(
            result.points.iter().map(|p| p.1).collect::<Vec<_>>(),
            [0., 0.1, 0.5, 0.9, 1.]
        );
        d.index = FULL;
        d.phase = CurvePhase::Feedback;
        assert!(d.pad_action(Button::Measure).is_none());
        assert!(d.pad_action(Button::More).is_none());
    }
}
