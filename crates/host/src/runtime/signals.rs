//! Passive observation of the timestamped SDL FIFO, before aim, smoothing and
//! device calibration. Never feeds values back into the mapping clock.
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
    older: Option<Sample>,
    last: Option<Sample>,
    gyro: VecDeque<[i32; 6]>,
    rumble: VecDeque<[u32; 3]>,
}

impl Default for Signals {
    fn default() -> Self {
        Self {
            start: Instant::now(),
            until: None,
            counts: GyroQuality::default(),
            older: None,
            last: None,
            gyro: VecDeque::with_capacity(SAMPLES),
            rumble: VecDeque::with_capacity(MOTOR_POINTS),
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
        }
        self.until = Some(Instant::now() + Duration::from_secs(4));
    }

    pub fn preview(&self) -> Option<SignalPreview> {
        self.until
            .filter(|end| *end > Instant::now())
            .map(|_| SignalPreview {
                time_ms: self.start.elapsed().as_millis() as u64,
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

    pub fn gyro(&mut self, time: SampleTime, value: [f32; 3]) {
        let counts = &mut self.counts;
        counts.received += 1;
        if !value.iter().all(|v| v.is_finite() && v.abs() < 100.) {
            counts.invalid += 1;
            self.last = None;
            self.older = None;
            self.gyro.clear();
            return;
        }
        let c = Sample { time, value };
        let prev = self.last.replace(c);
        let host = prev.and_then(|p| interval(p.time.host_ns, time.host_ns));
        let sensor = prev.and_then(|p| interval(p.time.sensor_ns, time.sensor_ns));
        counts.shared_host += u64::from(host == Some(0));
        counts.sensor_advanced += u64::from(sensor.is_some_and(|v| v > 0));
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
        let [x, y, z] = value.map(|v| (v.to_degrees() * 1000.).round() as i32);
        self.gyro
            .push_back([x, y, z, micros(host), micros(sensor), class]);
    }

    pub fn integrated(&mut self) {
        self.counts.integrated += 1;
    }

    pub fn finish_window(&mut self, elapsed: Duration) -> GyroQuality {
        let mut result = std::mem::take(&mut self.counts);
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
