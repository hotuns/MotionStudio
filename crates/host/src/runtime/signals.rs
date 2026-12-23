//! Passive observation of the timestamped SDL FIFO, before aim, smoothing and
//! device calibration. Never feeds values back into the mapping clock.
mod imu;
use motion_core::{
    protocol::{GyroQuality, SignalPreview},
    timing::{SampleTime, MAX_GAP_NS},
};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

const SAMPLES: usize = 64;
const MOTOR_POINTS: usize = 32;
const MOTION: f32 = 5.0_f32.to_radians();

#[derive(Clone, Copy)]
struct Sample {
    time: SampleTime,
    value: [f32; 3],
}

fn interval(start: u64, end: u64) -> Option<u64> {
    (start != 0 && end >= start).then(|| end - start)
}

fn micros(dt: Option<u64>) -> i32 {
    dt.map_or(-1, |ns| (ns / 1000).min(i32::MAX as u64) as i32)
}

// Flag only a moving, evenly timed non-flat triple whose middle vector is
// within 1% of one step from the midpoint. Real smooth motion can also match.
fn linear_middle(a: Sample, b: Sample, c: Sample) -> bool {
    let cadence = |clock: fn(SampleTime) -> u64| {
        let ab = interval(clock(a.time), clock(b.time))?;
        let bc = interval(clock(b.time), clock(c.time))?;
        (ab > 0 && bc > 0).then_some((ab, bc))
    };
    let Some((ab, bc)) = cadence(|t| t.sensor_ns).or_else(|| cadence(|t| t.host_ns)) else {
        return false;
    };
    if ab.max(bc) > MAX_GAP_NS || ab.abs_diff(bc) > ab.min(bc) / 10 {
        return false;
    }
    let mut span = 0.;
    let mut residual = 0.;
    for i in 0..3 {
        span += (c.value[i] - a.value[i]).powi(2);
        residual += (a.value[i] + c.value[i] - 2. * b.value[i]).powi(2);
    }
    span >= 0.06_f32.to_radians().powi(2) && residual <= span * 0.0001
}

pub(super) struct Signals {
    start: Instant,
    until: Option<Instant>,
    counts: GyroQuality,
    mean_us: f64,
    m2: f64,
    older: Option<Sample>,
    last: Option<Sample>,
    gyro: VecDeque<[i32; 6]>,
    rumble: VecDeque<[u32; 3]>,
    acceleration: imu::Window,
    angular: imu::Window,
}

impl Default for Signals {
    fn default() -> Self {
        Self {
            start: Instant::now(),
            until: None,
            counts: GyroQuality::default(),
            mean_us: 0.,
            m2: 0.,
            older: None,
            last: None,
            gyro: VecDeque::with_capacity(SAMPLES),
            rumble: VecDeque::with_capacity(MOTOR_POINTS),
            acceleration: Default::default(),
            angular: Default::default(),
        }
    }
}

impl Signals {
    pub fn reset(&mut self) {
        let until = self.until;
        *self = Self::default();
        self.until = until;
    }

    pub fn watch(&mut self) {
        if !self.watching() {
            self.gyro.clear();
            self.rumble.clear();
            self.clear_imu();
        }
        self.until = Some(Instant::now() + Duration::from_secs(4));
    }

    pub fn clear_imu(&mut self) {
        self.acceleration.clear();
        self.angular.clear();
    }

    pub fn preview(&self, now_ns: u64) -> Option<SignalPreview> {
        self.until
            .filter(|end| *end > Instant::now())
            .map(|_| SignalPreview {
                time_ms: self.start.elapsed().as_millis() as u64,
                accel: self.acceleration.snapshot(now_ns),
                angular: self.angular.snapshot(now_ns),
                gyro: self.gyro.iter().copied().collect(),
                rumble: self.rumble.iter().copied().collect(),
            })
    }

    fn watching(&self) -> bool { self.until.is_some_and(|end| Instant::now() < end) }

    pub fn motors(&mut self, values: [f32; 2]) {
        if !self.watching() { return; }
        if self.rumble.len() == MOTOR_POINTS {
            self.rumble.pop_front();
        }
        let [strong, weak] = values.map(|v| (v.clamp(0., 1.) * 1000.).round() as u32);
        self.rumble
            .push_back([self.start.elapsed().as_millis() as u32, strong, weak]);
    }

    pub fn accel(&mut self, time: SampleTime, value: [f32; 3]) {
        if self.watching() {
            self.acceleration.push(time.host_ns, value.map(|v| v / 9.80665));
        }
    }

    pub fn gyro(&mut self, time: SampleTime, value: [f32; 3]) {
        let counts = &mut self.counts;
        counts.received += 1;
        if !value.iter().all(|v| v.is_finite() && v.abs() < 100.) {
            counts.invalid += 1;
            self.last = None;
            self.older = None;
            self.gyro.clear();
            self.angular.clear();
            return;
        }
        let c = Sample { time, value };
        let prev = self.last.replace(c);
        let host = prev.and_then(|p| interval(p.time.host_ns, time.host_ns));
        let sensor = prev.and_then(|p| interval(p.time.sensor_ns, time.sensor_ns));
        counts.shared_host += u64::from(host == Some(0));
        // Welford variance over positive sensor-clock intervals. Never substitute host time.
        if let Some(dt) = sensor.filter(|v| *v > 0) {
            counts.sensor_advanced += 1;
            let us = dt as f64 / 1000.;
            let delta = us - self.mean_us;
            self.mean_us += delta / counts.sensor_advanced as f64;
            self.m2 += delta * (us - self.mean_us);
        }
        let moving = value.iter().map(|v| v * v).sum::<f32>() >= MOTION * MOTION;
        counts.moving += u64::from(moving);
        let mut class = 0;
        if let Some(b) = prev.filter(|_| host.is_some_and(|dt| dt <= MAX_GAP_NS)) {
            if b.value == value {
                counts.repeated += 1;
                class = 1;
            } else if let Some(a) = self.older {
                if a.value != b.value
                    && b.value.iter().map(|v| v * v).sum::<f32>() >= MOTION * MOTION
                    && linear_middle(a, b, c)
                {
                    counts.linear += 1;
                    if let Some(row) = self.gyro.back_mut() {
                        row[5] = 2;
                    }
                }
            }
            self.older = Some(b);
        } else {
            self.older = None;
            self.gyro.clear();
        }
        if !self.watching() { return; }
        if self.gyro.len() == SAMPLES {
            self.gyro.pop_front();
        }
        let degrees = value.map(f32::to_degrees);
        self.angular.push(time.host_ns, degrees);
        let [x, y, z] = degrees.map(|v| (v * 1000.).round() as i32);
        self.gyro
            .push_back([x, y, z, micros(host), micros(sensor), class]);
    }

    pub fn integrated(&mut self, ns_batch: bool) {
        self.counts.integrated += 1;
        self.counts.ns_batch_integrated += u64::from(ns_batch);
    }

    pub fn finish_window(&mut self, elapsed: Duration) -> GyroQuality {
        let mut result = std::mem::take(&mut self.counts);
        if result.sensor_advanced > 1 {
            result.interval_us = Some(self.mean_us);
            result.jitter_us = Some((self.m2 / result.sensor_advanced as f64).sqrt());
        }
        self.mean_us = 0.;
        self.m2 = 0.;
        result.window += 1;
        result.elapsed_us = elapsed.as_micros() as u64;
        self.counts.window = result.window;
        // Never assign a midpoint to an already published window.
        self.older = None;
        if result.received == 0 {
            self.gyro.clear();
            self.last = None;
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ns_batches_keep_raw_arrival_stats_separate_from_integrated_samples() {
        let mut signals = Signals::default();
        for i in 0..=300 {
            let time = SampleTime {
                host_ns: 1_000_000_000 + i / 3 * 10_000_000,
                sensor_ns: (i + 1) * 3_329_321,
            };
            signals.gyro(time, [0.; 3]);
            if i > 0 {
                signals.integrated(true);
            }
        }
        let q = signals.finish_window(Duration::from_secs(1));
        assert_eq!((q.shared_host, q.sensor_advanced), (200, 300));
        assert_eq!((q.integrated, q.ns_batch_integrated), (300, 300));
        signals.integrated(false);
        let q = signals.finish_window(Duration::from_secs(1));
        assert_eq!((q.integrated, q.ns_batch_integrated), (1, 0));
    }

    #[test]
    fn sensor_intervals_use_sample_time_and_reset_per_window() {
        let mut signals = Signals::default();
        for sensor_ns in [1_000_000, 2_000_000, 5_000_000, 5_000_000] {
            signals.gyro(SampleTime { host_ns: 10, sensor_ns }, [0.; 3]);
        }
        let result = signals.finish_window(Duration::from_secs(1));
        assert_eq!(result.interval_us, Some(2000.));
        assert_eq!(result.jitter_us, Some(1000.));
        assert_eq!(signals.finish_window(Duration::from_secs(1)).jitter_us, None);
    }
}
