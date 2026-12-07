//! Original FlexInput apply_pin function, c69f53ad (MIT), and shared Sony sample staging.
use flexinput_core::Signal;
pub fn apply_pin(pins: &mut flexinput_hidmaestro::encode::PinState, pin: &str, value: Signal) {
    match (pin, value) {
        ("left_stick", Signal::Vec2(v)) => {
            pins.set("left_stick_x", v.x, true);
            pins.set("left_stick_y", v.y, true);
        }
        ("right_stick", Signal::Vec2(v)) => {
            pins.set("right_stick_x", v.x, true);
            pins.set("right_stick_y", v.y, true);
        }
        ("dpad", Signal::Vec2(v)) => {
            pins.set("dpad_left", 0.0, v.x < -0.5);
            pins.set("dpad_right", 0.0, v.x > 0.5);
            pins.set("dpad_up", 0.0, v.y > 0.5);
            pins.set("dpad_down", 0.0, v.y < -0.5);
        }
        _ => pins.set(pin, value.as_float(), value.as_bool()),
    }
}

// Shared by the DS4 HID and DualSense USB adapters. Both pinned Sony
// calibration reports advertise 16 counts/(deg/s) and 8192 counts/g.
#[derive(Default)]
pub(crate) struct SensorStream {
    pub ticks: u32,
    last_ns: Option<u64>,
    acceleration: glam::Vec3,
    pub active: bool,
    pub clear_pending: bool,
    pub dropped: u64,
}

impl SensorStream {
    pub fn sample(&mut self, pins: &mut flexinput_hidmaestro::encode::PinState,
                  ns: u64, divisor: u128, gyro: [f32; 3], accel: [f32; 3]) {
        // Quantize endpoints independently to retain fractional ticks. A clock
        // epoch change or a stale gap starts a new span without a time jump.
        let ticks = |ns: u64| u128::from(ns) * 3 / divisor;
        let step = self.last_ns
            .filter(|&last| ns.checked_sub(last).is_some_and(|dt| dt <= 50_000_000))
            .map_or(1, |last| (ticks(ns) - ticks(last)).max(1) as u32);
        self.ticks = self.ticks.wrapping_add(step);
        self.last_ns = Some(ns);
        self.acceleration = glam::Vec3::from_array(accel);
        self.active = true;
        Self::write(pins, gyro, accel);
    }

    pub fn stamp_ds4(&self, report: &mut [u8]) {
        if let Some(field) = report.get_mut(10..12) {
            field.copy_from_slice(&(self.ticks as u16).to_le_bytes());
        }
    }

    pub fn clear(&mut self, pins: &mut flexinput_hidmaestro::encode::PinState, active: bool) {
        self.ticks = self.ticks.wrapping_add(1);
        self.last_ns = None;
        self.active = active;
        self.clear_pending = true;
        let gravity = self.acceleration.try_normalize().unwrap_or(glam::Vec3::Z);
        Self::write(pins, [0.0; 3], gravity.to_array());
    }

    fn write(pins: &mut flexinput_hidmaestro::encode::PinState, gyro: [f32; 3], accel: [f32; 3]) {
        // PinState and encode_report_into own the axis/sign and int16 conversions.
        for (name, value) in ["gyro_x", "gyro_y", "gyro_z"].into_iter().zip(gyro) {
            pins.set(name, value * (16.0 / 32767.0), false);
        }
        for (name, value) in ["accel_x", "accel_y", "accel_z"].into_iter().zip(accel) {
            pins.set(name, value * (8192.0 / 32767.0), false);
        }
    }
}

#[cfg(test)]
mod sensor_tests {
    use super::SensorStream;
    use flexinput_hidmaestro::{encode::{PinState, encode_report}, profile::{Profile, presets::DUALSHOCK_4_V2_JSON}};

    #[test]
    fn ds4_report_uses_sensor_time_and_the_calibrated_sony_axes() {
        let profile = Profile::from_json(DUALSHOCK_4_V2_JSON).unwrap();
        let mut pins = PinState::new();
        let mut stream = SensorStream::default();
        let report = |s: &SensorStream, p: &PinState| {
            let mut bytes = encode_report(&profile, &p.state());
            s.stamp_ds4(&mut bytes);
            bytes
        };
        stream.sample(&mut pins, 0, 16_000, [1., 2., 3.], [0., 0., 1.]);
        let first = report(&stream, &pins);
        let axis = |i: usize| i16::from_le_bytes([first[i], first[i+1]]);
        assert_eq!([axis(13),axis(15),axis(17)], [32,-48,-16]);
        assert_eq!([axis(19),axis(21),axis(23)], [0,8192,0]);
        pins.set("btn_south", 1., true);
        assert_eq!(report(&stream, &pins)[10..12], first[10..12]);
        for n in 1..=2 {
            stream.sample(&mut pins, n*1_000_000, 16_000, [1.;3], [0.,0.,2.]);
        }
        assert_eq!(stream.ticks, 376);
        stream.ticks = u16::MAX as u32;
        stream.clear(&mut pins, false);
        let neutral = report(&stream, &pins);
        assert_eq!(neutral[10..12], [0;2]);
        assert_eq!(neutral[13..19], [0;6]);
        assert_eq!(neutral[21..23], 8192i16.to_le_bytes());
    }
}
