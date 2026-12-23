//! Estimate horizontal image speed near the optical centre. The same window and FOV must be
//! used for all samples. Normalizing by full travel cancels the unknown focal length.
use motion_core::{
    protocol::CURVE_SCAN_LEVELS,
    stick_response::{ResponsePoint, RightStickCurve},
};
use serde::Serialize;

pub(super) const WIDTH: usize = 320;
pub(super) const ROWS: usize = 11;
const RADIUS: usize = 96;
const PATCH: usize = 80;
const MIN_PAIRS: usize = 8;
const TICKS_PER_SEC: f32 = 10_000_000.;

#[derive(Clone)]
pub(super) struct Frame {
    pub time_100ns: i64,
    pub pixels: Vec<u8>,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub(super) struct Reading {
    /// Signed pixels per second in the downsampled crop. Positive moves toward screen right.
    pub speed: f32,
    pub pairs: usize,
}

#[derive(Clone, Debug, Serialize)]
pub(super) struct Sample {
    pub percent: u8,
    pub left: Reading,
    pub right: Reading,
}

#[derive(Clone, Debug, Serialize)]
pub(super) struct Fit {
    pub points: Vec<[f32; 3]>,
    /// Last still and first reliably moving travel percentages.
    pub deadzone: [u8; 2],
}

// Zero-mean normalized cross correlation tolerates exposure changes. Integer sums are exact
// for these 80-byte windows. Require at least four grey levels of standard deviation.
fn correlation(a: &[u8], b: &[u8]) -> f32 {
    let (mut x, mut y, mut xx, mut yy, mut xy) = (0, 0, 0, 0, 0);
    for (&a, &b) in a.iter().zip(b) {
        let (a, b) = (a as i32, b as i32);
        x += a;
        y += b;
        xx += a * a;
        yy += b * b;
        xy += a * b;
    }
    let n = PATCH as i32;
    let (vx, vy) = (n * xx - x * x, n * yy - y * y);
    if vx.min(vy) < 16 * n * n {
        return -1.;
    }
    (n * xy - x * y) as f32 / (vx as f32 * vy as f32).sqrt()
}

fn row_shift(a: &[u8], b: &[u8]) -> Option<f32> {
    let mut scores = [-1.; 2 * RADIUS + 1];
    let mut best = 0;
    // Symmetric offsets keep both patches near the centre, reducing distortion during pans.
    for i in 0..scores.len() {
        let x = (WIDTH - PATCH + RADIUS - i) / 2;
        let y = x + i - RADIUS;
        scores[i] = correlation(&a[x..x + PATCH], &b[y..y + PATCH]);
        if scores[i] > scores[best] {
            best = i;
        }
    }
    let peak = scores[best];
    if peak < 0.68 || best == 0 || best == 2 * RADIUS {
        return None;
    }
    // Periodic scenery (e.g. railings) can have multiple equally good displacements.
    if scores
        .iter()
        .enumerate()
        .any(|(i, &s)| i.abs_diff(best) > 4 && s > peak - 0.06)
    {
        return None;
    }
    let (lo, hi) = (scores[best - 1], scores[best + 1]);
    let subpixel = (hi - lo) * 0.5 / (2. * peak - lo - hi).max(1e-5);
    Some(best as f32 - RADIUS as f32 + subpixel)
}

fn displacement(a: &Frame, b: &Frame) -> Option<f32> {
    let mut votes = [0.; ROWS];
    let mut n = 0;
    for (x, y) in a
        .pixels
        .chunks_exact(WIDTH)
        .zip(b.pixels.chunks_exact(WIDTH))
    {
        if let Some(shift) = row_shift(x, y) {
            votes[n] = shift;
            n += 1;
        }
    }
    let votes = &mut votes[..n];
    votes.sort_unstable_by(f32::total_cmp);
    if n < 4 {
        return None;
    }
    let median = (votes[n / 2] + votes[(n - 1) / 2]) / 2.;
    let tolerance = (0.06 * median.abs()).max(1.25);
    let agreeing = votes
        .iter()
        .filter(|&&v| (v - median).abs() <= tolerance)
        .count();
    (agreeing >= 4 && agreeing * 5 >= 3 * n).then_some(median)
}

#[derive(Default)]
pub(super) struct Tracker {
    first: Option<Frame>,
    previous: Option<Frame>,
    elapsed: i64,
    attempts: usize,
    // Retain just two sets of strips per leg. All other data are displacement and time.
    pairs: Vec<(f32, i64)>,
}

impl Tracker {
    pub fn push(&mut self, frame: Frame) {
        if frame.pixels.len() != WIDTH * ROWS {
            return;
        }
        if let Some(prev) = &self.previous {
            let dt = frame.time_100ns.saturating_sub(prev.time_100ns);
            if dt < 30_000 {
                return;
            }
            self.elapsed = self.elapsed.saturating_add(dt);
            if dt <= 750_000 {
                self.attempts += 1;
                if let Some(dx) = displacement(prev, &frame) {
                    self.pairs.push((dx, dt));
                }
            }
        } else {
            self.first = Some(frame.clone());
        }
        self.previous = Some(frame);
    }

    pub fn finish(&self) -> Result<Reading, &'static str> {
        let pairs = self.pairs.len();
        let ticks: i64 = self.pairs.iter().map(|p| p.1).sum();
        if self.attempts < MIN_PAIRS || self.elapsed < 3_000_000 {
            return Err("few_frames");
        }
        if pairs * 5 < self.attempts * 3 {
            return Err("poor_texture");
        }
        if pairs < MIN_PAIRS || ticks < 3_000_000 || ticks < self.elapsed / 5 * 3 {
            return Err("few_frames");
        }
        // Integrate over time to include repeated frames when capture outruns rendering.
        // Compare thirds to distinguish a steady pan from acceleration or a change of direction.
        let distance: f32 = self.pairs.iter().map(|p| p.0).sum();
        let path: f32 = self.pairs.iter().map(|p| p.0.abs()).sum();
        if path - distance.abs() > 0.15 * path + 0.1 * pairs as f32 {
            return Err("unstable");
        }
        let mut speed = distance * TICKS_PER_SEC / ticks as f32;
        for i in 0..3 {
            let chunk = &self.pairs[i * pairs / 3..(i + 1) * pairs / 3];
            let dx: f32 = chunk.iter().map(|p| p.0).sum();
            let dt: i64 = chunk.iter().map(|p| p.1).sum();
            if (dx * TICKS_PER_SEC / dt as f32 - speed).abs() > 0.3 * speed.abs() + 5. {
                return Err("unstable");
            }
        }
        // Near the deadzone, fitting a fraction of a pixel per frame accumulates bias.
        // Use the longer baseline when the endpoints agree with the observed trajectory.
        let estimate = speed * self.elapsed as f32 / TICKS_PER_SEC;
        if estimate.abs() < 45. {
            if let (Some(first), Some(last)) = (&self.first, &self.previous) {
                if let Some(dx) = displacement(first, last) {
                    if (dx - estimate).abs() <= 0.5 * dx.abs() + 1. {
                        speed = dx * TICKS_PER_SEC / self.elapsed as f32;
                    }
                }
            }
        }
        Ok(Reading { speed, pairs })
    }
}

pub(super) fn check_full(row: &Sample) -> Result<(), &'static str> {
    let (a, b) = (row.left.speed, row.right.speed);
    if row.percent != 100 || !a.is_finite() || !b.is_finite() {
        return Err("incomplete");
    }
    if a.abs().max(b.abs()) < 35. {
        return Err("no_motion");
    }
    if (a + b).abs() > 0.1 * (a.abs() + b.abs()) {
        return Err("asymmetric");
    }
    Ok(())
}

pub(super) fn fit(rows: &[Sample]) -> Result<Fit, &'static str> {
    if rows.iter().map(|s| s.percent).ne(CURVE_SCAN_LEVELS) {
        return Err("incomplete");
    }
    let full = rows.last().ok_or("incomplete")?;
    check_full(full)?;
    let sign = full.left.speed.signum(); // Also accept games with inverted horizontal look.
    let scale = (full.left.speed - full.right.speed).abs() * 0.5;
    let mut points = vec![[0., 0., 1.]];
    let mut deadzone = [0, 0];
    let mut peak = 0f32;
    for row in rows {
        let left = row.left.speed * sign;
        let right = -row.right.speed * sign;
        if !left.is_finite()
            || !right.is_finite()
            || row.left.pairs.min(row.right.pairs) < MIN_PAIRS
        {
            return Err("incomplete");
        }
        let mean = (left + right) * 0.5;
        if left.min(right) < -2. || (left - right).abs() > (0.2 * mean).max(4.) {
            return Err("asymmetric");
        }
        // A shift below ~one pixel per half-second is below the useful resolution of a leg.
        let speed = if mean <= 2. { 0. } else { mean / scale };
        if speed + 0.03 < peak || (speed == 0. && peak > 0.) {
            return Err("non_monotone");
        }
        if speed == 0. {
            deadzone[0] = row.percent;
        } else if deadzone[1] == 0 {
            deadzone[1] = row.percent;
        }
        // Preserve plateaux, absorbing only small downward fluctuations from capture noise.
        peak = peak.max(speed);
        points.push([row.percent as f32 / 100., peak.min(1.), 1.]);
    }
    let fit = Fit { points, deadzone };
    fit.curve().validate().map_err(|_| "non_monotone")?;
    Ok(fit)
}

impl Fit {
    pub(super) fn curve(&self) -> RightStickCurve {
        RightStickCurve {
            enabled: true,
            points: self
                .points
                .iter()
                .map(|&[x, y, p]| ResponsePoint(x, y, p))
                .collect(),
            ..Default::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texture(x: i32, row: usize) -> u8 {
        let seed = (x + (row as i32) * 4096) as u32;
        let mixed = seed.wrapping_mul(0x1234_5679);
        ((mixed ^ mixed.rotate_left(15)).wrapping_mul(0x97af_6123) >> 24) as u8
    }

    fn frame(time_100ns: i64, offset: f32) -> Frame {
        let mut pixels = vec![0; WIDTH * ROWS];
        for (i, val) in pixels.iter_mut().enumerate() {
            let row = i / WIDTH;
            let x = (i % WIDTH) as f32 - offset;
            let start = x.floor() as i32;
            let t = x - x.floor();
            *val =
                (texture(start, row) as f32 * (1. - t) + texture(start + 1, row) as f32 * t) as u8;
        }
        Frame { time_100ns, pixels }
    }

    #[test]
    fn signed_motion_ignores_hud_and_exposure() {
        let a = frame(0, 0.);
        for dx in [-33., -5.5, 0., 11., 65.] {
            let mut b = frame(100_000, dx);
            b.pixels[..2 * WIDTH].copy_from_slice(&a.pixels[..2 * WIDTH]);
            for v in &mut b.pixels {
                *v = *v / 2 + 70;
            }
            let measured = displacement(&a, &b).unwrap();
            assert!((measured - dx).abs() < 0.15, "{measured} vs {dx}");
        }
    }

    #[test]
    fn rejects_featureless_repetitive_unrelated_and_out_of_range_frames() {
        let a = frame(0, 0.);
        for dx in [96., 170., 512.] {
            assert_eq!(displacement(&a, &frame(1, dx)), None);
        }
        let mut tracker = Tracker::default();
        for i in 0..16 {
            tracker.push(Frame {
                time_100ns: i * 330_000,
                pixels: vec![0; ROWS * WIDTH],
            });
        }
        assert_eq!(tracker.finish().unwrap_err(), "poor_texture");
        let stripes = Frame {
            time_100ns: 0,
            pixels: (0..ROWS * WIDTH).map(|x| (x % 12 * 16) as u8).collect(),
        };
        assert_eq!(displacement(&stripes, &stripes), None);
    }

    #[test]
    fn capture_clock_includes_repeated_frames_and_rejects_old_frames() {
        let mut tracker = Tracker::default();
        for i in 0..=36 {
            tracker.push(frame(i * 175_000, -((i / 2) as f32) * 7.));
            tracker.push(frame(i * 175_000 - 1, 60.));
        }
        let reading = tracker.finish().unwrap();
        assert_eq!(reading.pairs, 36);
        assert!((reading.speed + 200.).abs() < 1.);
    }

    #[test]
    fn very_slow_motion_uses_longer_baseline() {
        let mut tracker = Tracker::default();
        for i in 0..=30 {
            tracker.push(frame(i * 200_000, i as f32 * 0.1));
        }
        assert!((tracker.finish().unwrap().speed - 5.).abs() < 0.1);
    }

    #[test]
    fn stationary_is_measurable_but_gaps_and_reversals_are_not() {
        let mut tracker = Tracker::default();
        for i in 0..=12 {
            tracker.push(frame(i * 300_000, 0.));
        }
        assert!(tracker.finish().unwrap().speed.abs() < 0.01);
        tracker.push(frame(9_000_000, 0.));
        assert_eq!(tracker.finish().unwrap_err(), "few_frames");
        let mut tracker = Tracker::default();
        for i in 0..=18 {
            tracker.push(frame(i * 300_000, (i - 9).abs() as f32 * 8.));
        }
        assert_eq!(tracker.finish().unwrap_err(), "unstable");
    }

    fn row(percent: u8, speed: f32) -> Sample {
        Sample {
            percent,
            left: Reading { speed, pairs: 29 },
            right: Reading {
                speed: -speed,
                pairs: 31,
            },
        }
    }

    #[test]
    fn synthetic_bidirectional_scan_recovers_quadratic_response() {
        // 600 ms per direction at 60 Hz. Even full travel moves a fractional pixel per frame.
        let response = |p: u8| (f32::from(p.saturating_sub(10)) / 90.).powi(2);
        let rows = CURVE_SCAN_LEVELS.map(|percent| {
            let measure = |direction: f32| {
                let speed = direction * 1_175. * response(percent);
                let mut tracker = Tracker::default();
                for i in 0..=36 {
                    tracker.push(frame(i * 10_000_000 / 60, i as f32 * speed / 60.));
                }
                tracker
                    .finish()
                    .unwrap_or_else(|err| panic!("travel {percent}%, direction {direction}: {err}"))
            };
            Sample {
                percent,
                left: measure(1.),
                right: measure(-1.),
            }
        });
        let curve = fit(&rows).unwrap();
        assert_eq!(curve.deadzone, [10, 15]);
        // Drive a second synthetic capture through the same inverse used by MS.
        let candidate = curve.curve();
        let verified = CURVE_SCAN_LEVELS.map(|percent| {
            let travel = candidate.compensation_travel(f32::from(percent) / 100.);
            let speed = 1175. * ((travel - 0.1) / 0.9).max(0.).powi(2);
            let measure = |sign: f32| {
                let mut tracker = Tracker::default();
                for i in 0..=36 {
                    tracker.push(frame(i * 10_000_000 / 60, sign * i as f32 * speed / 60.));
                }
                tracker.finish().unwrap()
            };
            Sample {
                percent,
                left: measure(1.),
                right: measure(-1.),
            }
        });
        for [target, actual, _] in fit(&verified).unwrap().points {
            assert!((actual - target).abs() < 0.025, "{target}: {actual}");
        }
        assert_eq!(curve.points.len(), CURVE_SCAN_LEVELS.len() + 1);
        for (point, percent) in curve.points[1..].iter().zip(CURVE_SCAN_LEVELS) {
            assert_eq!(point[0], f32::from(percent) / 100.);
            assert!((point[1] - response(percent)).abs() < 0.01, "{point:?}");
        }
    }

    #[test]
    fn normalizes_full_travel_and_accepts_inversion_and_small_noise() {
        let mut rows = CURVE_SCAN_LEVELS.map(|x| row(x, -10. * x.saturating_sub(15) as f32));
        rows[5] = row(40, -140.);
        let fit = fit(&rows).unwrap();
        assert_eq!(fit.deadzone, [15, 20]);
        assert_eq!(fit.points[0], [0., 0., 1.]);
        assert_eq!(fit.points[5][1], fit.points[6][1]);
        assert_eq!(fit.points[7], [0.5, 350. / 850., 1.]);
        assert_eq!(fit.points.last().unwrap(), &[1., 1., 1.]);
    }

    #[test]
    fn refuses_missing_asymmetric_or_non_monotone_measurements() {
        let mut rows = CURVE_SCAN_LEVELS.map(|x| row(x, f32::from(x)));
        assert_eq!(fit(&rows[1..]).unwrap_err(), "incomplete");
        assert_eq!(check_full(&row(100, 0.)).unwrap_err(), "no_motion");
        rows[4].right.speed = rows[4].left.speed;
        assert_eq!(fit(&rows).unwrap_err(), "asymmetric");
        rows[4] = row(30, -30.);
        assert_eq!(fit(&rows).unwrap_err(), "asymmetric");
        rows[4] = row(30, 10.);
        assert_eq!(fit(&rows).unwrap_err(), "non_monotone");
    }
}
