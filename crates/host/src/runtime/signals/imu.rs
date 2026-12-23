//! Passive controller diagnostics. A short ring of 10 ms buckets keeps work
//! per sample constant and storage independent of the sensor report rate.
//! Use SDL host timestamps for the common time base across the two sensors.
//! Individual readings within a batched report still count separately.
use motion_core::{protocol::ImuWindow, timing::MAX_EVENT_AGE_NS};
use std::collections::VecDeque;

const MS: u64 = 1_000_000;
const BUCKET: u64 = 10 * MS;
const SPAN: u64 = 1500 * MS;

struct Bucket {
    first: u64,
    count: u32,
    sum: [f64; 4],
    squares: [f64; 4],
    min: [f32; 3],
    max: [f32; 3],
}

impl Bucket {
    fn new(first: u64, value: [f32; 3]) -> Self {
        Self {
            first,
            count: 0,
            sum: [0.; 4],
            squares: [0.; 4],
            min: value,
            max: value,
        }
    }

    fn add(&mut self, value: [f32; 3]) {
        self.count += 1;
        let [x, y, z] = value.map(f64::from);
        let length = (x * x + y * y + z * z).sqrt();
        for (i, v) in [x, y, z, length].into_iter().enumerate() {
            self.sum[i] += v;
            self.squares[i] += v * v;
        }
        for (i, v) in value.into_iter().enumerate() {
            self.min[i] = self.min[i].min(v);
            self.max[i] = self.max[i].max(v);
        }
    }
}

#[derive(Default)]
pub(super) struct Window {
    buckets: VecDeque<Bucket>,
    latest: [f32; 3],
    last: u64,
    serial: u64,
}

impl Window {
    pub(super) fn clear(&mut self) {
        self.buckets.clear();
    }

    pub(super) fn push(&mut self, stamp: u64, value: [f32; 3]) {
        if !value.iter().all(|x| x.is_finite()) {
            self.clear();
            return;
        }
        if stamp < self.last || stamp - self.last > MAX_EVENT_AGE_NS {
            self.clear();
        }
        self.last = stamp;
        self.latest = value;
        self.serial += 1;
        while self.buckets.front().is_some_and(|b| stamp - b.first > SPAN) {
            self.buckets.pop_front();
        }
        if self
            .buckets
            .back()
            .is_none_or(|b| stamp - b.first >= BUCKET)
        {
            self.buckets.push_back(Bucket::new(stamp, value));
        }
        self.buckets.back_mut().unwrap().add(value);
    }

    pub(super) fn snapshot(&self, now: u64) -> Option<ImuWindow> {
        let first = self.buckets.front()?.first;
        let age = now.checked_sub(self.last)?;
        if age > MAX_EVENT_AGE_NS {
            return None;
        }
        let mut all = Bucket::new(first, self.latest);
        for b in &self.buckets {
            all.count += b.count;
            for i in 0..4 {
                all.sum[i] += b.sum[i];
                all.squares[i] += b.squares[i];
            }
            for i in 0..3 {
                all.min[i] = all.min[i].min(b.min[i]);
                all.max[i] = all.max[i].max(b.max[i]);
            }
        }
        let n = f64::from(all.count);
        let mean = |i: usize| all.sum[i] / n;
        let deviation = |i: usize| (all.squares[i] / n - mean(i).powi(2)).max(0.).sqrt() as f32;
        Some(ImuWindow {
            latest: self.latest,
            mean: std::array::from_fn(|i| mean(i) as f32),
            stddev: std::array::from_fn(deviation),
            min: all.min,
            max: all.max,
            norm_mean: mean(3) as f32,
            norm_stddev: deviation(3),
            count: all.count,
            duration_ms: ((self.last - first) / MS) as u32,
            age_ms: (age / MS) as u32,
            serial: self.serial,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::{SampleTime, Signals};
    use super::*;
    use std::time::Instant;

    fn time(ms: u64) -> SampleTime {
        SampleTime {
            host_ns: ms * MS,
            sensor_ns: 0,
        }
    }

    #[test]
    fn stationary_readings_preserve_under_reporting_and_gyro_bias() {
        let mut signals = Signals::default();
        signals.accel(time(1), [0., 9.80665, 0.]);
        signals.gyro(time(1), [0.; 3]);
        assert!(signals.preview(MS).is_none());
        signals.watch();
        assert!(signals.preview(MS).unwrap().accel.is_none());
        for ms in 100..=1600 {
            signals.accel(time(ms), [0., -9.80665 * 0.75, 0.]);
            signals.gyro(time(ms), [0., 0., 2f32.to_radians()]);
        }
        let preview = signals.preview(1610 * MS).unwrap();
        let a = preview.accel.unwrap();
        assert_eq!((a.count, a.duration_ms, a.age_ms), (1501, 1500, 10));
        assert!((a.norm_mean - 0.75).abs() < 1e-6);
        assert!((a.mean[1] + 0.75).abs() < 1e-6);
        assert!(a.norm_stddev < 1e-6);
        let w = preview.angular.unwrap();
        assert!((w.mean[2] - 2.).abs() < 1e-6);
        assert_eq!(a.count, w.count);
        assert_eq!(preview.gyro.len(), 64);
        signals.until = Some(Instant::now());
        signals.watch();
        let preview = signals.preview(1610 * MS).unwrap();
        assert!(preview.accel.is_none() && preview.angular.is_none());
    }

    #[test]
    fn batch_samples_and_vector_norms_are_independent() {
        let mut w = Window::default();
        w.push(MS, [-1., 0., 0.]);
        w.push(MS, [1., 0., 0.]);
        w.push(MS, [0., 2., 0.]);
        let s = w.snapshot(MS).unwrap();
        assert_eq!((s.count, s.duration_ms, s.serial), (3, 0, 3));
        assert_eq!(s.mean[0], 0.);
        assert_eq!(s.min, [-1., 0., 0.]);
        assert_eq!(s.max, [1., 2., 0.]);
        assert_eq!(s.latest, [0., 2., 0.]);
        assert!((s.stddev[0] - (2f32 / 3.).sqrt()).abs() < 1e-6);
        assert!((s.norm_mean - 4. / 3.).abs() < 1e-6);
        assert!((s.norm_stddev - 2f32.sqrt() / 3.).abs() < 1e-6);
    }

    #[test]
    fn expires_buckets_and_drops_discontinuous_samples() {
        let mut w = Window::default();
        for i in 0..=20_000 {
            w.push(i * MS / 10, [i as f32, 0., 0.]);
        }
        let s = w.snapshot(2000 * MS).unwrap();
        assert!(w.buckets.len() <= 151);
        assert_eq!((s.count, s.min[0], s.duration_ms), (15001, 5000., 1500));
        assert!(w.snapshot(2101 * MS).is_none());
        w.push(2101 * MS, [0.; 3]);
        assert_eq!(w.snapshot(2101 * MS).unwrap().count, 1);
        w.push(2100 * MS, [0.; 3]);
        assert_eq!(w.snapshot(2100 * MS).unwrap().count, 1);
        w.push(2101 * MS, [f32::NAN; 3]);
        assert!(w.snapshot(2101 * MS).is_none());
    }
}
