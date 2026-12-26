use super::*;
use motion_core::protocol::TrainingView;

pub(super) struct Session {
    recording: Option<Recording>,
    engine: Box<Engine>,
    base: Box<Profile>,
    layers: motion_core::layers::LayerActivation,
    active: Vec<usize>,
    pub view: TrainingView,
    pressed: bool,
}

impl Session {
    fn mouse(&mut self) {
        let scale = f64::from(self.engine.profile.gyro.counts_per_degree);
        for (angle, count) in self
            .view
            .degrees
            .iter_mut()
            .zip(self.engine.frame.mouse_delta)
        {
            *angle += count / scale;
        }
    }
    fn sync(&mut self, edges: bool) {
        if self.base.layers.is_empty() || self.view.error.is_some() {
            return;
        }
        let engine = &self.engine;
        let active = self.layers.update_at(
            &self.base,
            edges,
            engine.layer_time_ns(),
            |input, pressed| engine.layer_input_value(input, &self.base, pressed),
        );
        if active == self.active {
            return;
        }
        self.active = active.to_vec();
        if let Err(e) = self
            .layers
            .apply(&self.base, &self.active, &mut self.engine)
        {
            self.view.error = Some(e.to_string());
            return;
        }
        self.view.layers = self
            .active
            .iter()
            .map(|i| self.base.layers[*i].name.clone())
            .collect();
    }
    pub fn stage(&mut self, index: u8, value: i16, host_ns: u64) {
        self.engine.stage_stick_axis(index, value, host_ns);
    }
    pub fn advance_input(&mut self, watermark: u64) {
        if self.view.error.is_some() {
            return;
        }
        self.engine.advance_input(watermark);
        self.mouse();
        self.sync(true);
    }
    pub fn output(&mut self, dt: f32, now: u64) {
        if self.view.error.is_some() {
            return;
        }
        if self
            .recording
            .as_ref()
            .is_some_and(|rec| rec.start.elapsed() >= Duration::from_secs(4))
        {
            if let Some(recording) = self.recording.take() {
                let token = self.view.token;
                let _ = std::thread::Builder::new()
                    .name("practice-replay".into())
                    .spawn(move || {
                        let result = recording
                            .compare()
                            .unwrap_or_else(|e| serde_json::json!({"error":e.to_string()}));
                        let _ = recording
                            .publisher
                            .reliable(Event::PracticeReplay { token, result });
                    });
            }
        }
        self.engine.advance_output(dt, now);
        self.mouse();
        if dt.is_finite() && dt > 0. && dt <= 0.05 {
            for (angle, rate) in self
                .view
                .degrees
                .iter_mut()
                .zip(self.engine.practice_camera_rate())
            {
                *angle += f64::from(rate) * f64::from(dt);
            }
        }
    }
    pub fn sample(&mut self, event: &InputEvent) {
        if self.view.error.is_some() {
            return;
        }
        if let Some(recording) = &mut self.recording {
            if matches!(event, InputEvent::Gyro { .. } | InputEvent::Accel { .. })
                && recording.events.len() < MAX_SAMPLES
            {
                recording.events.push(event.clone());
            }
        }
        self.engine.process(event);
        self.mouse();
        if matches!(
            event,
            InputEvent::Axis { .. } | InputEvent::Button { .. } | InputEvent::Touch { .. }
        ) {
            self.sync(true);
        }
        match event {
            InputEvent::Axis {
                index: 5, value, ..
            } => {
                if *value > 16384 && !self.pressed {
                    self.pressed = true;
                    // A complete pull and release can occur between two UI frames.
                    self.view.presses += 1;
                    if self.view.confirmations.len() == 32 {
                        self.view.confirmations.pop_front();
                    }
                    self.view.confirmations.push_back(self.view.degrees);
                } else if *value < 8192 {
                    self.pressed = false;
                }
            }
            _ => {}
        }
    }
}

const MAX_SAMPLES: usize = 65536;
struct Recording {
    start: Instant,
    publisher: Publisher,
    profiles: [Box<Profile>; 2],
    events: Vec<InputEvent>,
    bias: [f32; 3],
    calibration: motion_core::motion_config::SensorCalibration,
    identity: (u16, u16),
}
impl Recording {
    fn compare(&self) -> Result<serde_json::Value> {
        let samples = self
            .events
            .iter()
            .filter(|e| matches!(e, InputEvent::Gyro { .. }))
            .count();
        if samples < 2 || self.events.len() >= MAX_SAMPLES {
            bail!("Incomplete sensor recording")
        }
        let start = self.events[0].time().host_ns;
        let mut paths = vec![];
        for profile in &self.profiles {
            let mut engine = Engine::new((**profile).clone())?;
            engine.bias_rad_s = self.bias;
            engine.sensor_calibration = self.calibration.clone();
            engine.set_source_identity(self.identity.0, self.identity.1);
            let mut angle = [0_f64; 2];
            let mut path = vec![];
            let step = self.events.len().div_ceil(500);
            for (index, event) in self.events.iter().enumerate() {
                let frame = engine.process(event);
                for (a, d) in angle.iter_mut().zip(frame.mouse_delta) {
                    *a += d / f64::from(profile.gyro.counts_per_degree);
                }
                // Only decimate the display trace after processing all samples.
                if index % step == 0 || index + 1 == self.events.len() {
                    path.push([
                        event.time().host_ns.saturating_sub(start) as f64 / 1e6,
                        angle[0],
                        angle[1],
                    ]);
                }
            }
            paths.push(
                serde_json::json!({"path":path,"integrated":engine.clock.stats.integrated,
                "sensitivity":profile.gyro.sensitivity}),
            );
        }
        Ok(serde_json::json!({"samples":samples,"paths":paths}))
    }
}
impl Runtime {
    pub(super) fn record_practice(&mut self, token: u64, reference: Box<Profile>) -> Result<()> {
        let s = self
            .training
            .as_mut()
            .filter(|s| s.view.token == token)
            .context("No active practice session")?;
        let device = self.status.device.as_ref().context("No device")?;
        if self.status.emitting
            || self.status.state != "observing"
            || !device.gyro
            || s.recording.is_some()
        {
            bail!("Practice recording unavailable")
        }
        if reference.gyro.needs_accel() && !device.accelerometer {
            bail!("Accelerometer required")
        }
        s.recording = Some(Recording {
            start: Instant::now(),
            publisher: self.publisher.clone(),
            profiles: [reference, s.base.clone()],
            events: Vec::with_capacity(MAX_SAMPLES),
            bias: s.engine.bias_rad_s,
            calibration: s.engine.sensor_calibration.clone(),
            identity: (device.vendor, device.product),
        });
        Ok(())
    }

    pub(super) fn train(
        &mut self,
        token: u64,
        revision: u64,
        profile: Option<Box<Profile>>,
        candidate: Candidate,
    ) -> Result<()> {
        let Some(profile) = profile else {
            if self
                .training
                .as_ref()
                .is_some_and(|s| s.view.token == token)
            {
                self.training = None;
            }
            return Ok(());
        };
        let config = self.config.as_ref().context("Observation required")?;
        let device = self
            .status
            .device
            .as_ref()
            .context("Controller disconnected")?;
        if config.emit
            || self.status.state != "observing"
            || self.status.ui_navigation
            || self.status.revision != revision
            || self.output_paused()
        {
            bail!("Start controller observation first");
        }
        if profile.has_sensor_passthrough() {
            bail!("Sensor passthrough needs a game. Use pointer preview.");
        }
        if profile.layer_gyro_enabled() && !device.gyro {
            bail!("该接口没有体感，请选择右摇杆输入");
        }
        if profile.layer_needs_accel() && !device.accelerometer {
            bail!("This gyro space requires an accelerometer");
        }
        let Prepared {
            mut engine, layers, ..
        } = *candidate.context("Missing preview engine")??;
        engine.bias_rad_s = config.bias;
        engine.sensor_calibration = config.sensor_calibration.clone();
        engine.set_source_identity(device.vendor, device.product);
        engine.set_touchpad_count(device.touchpads);
        Self::seed_controls(&mut engine, &self.status);
        let mut session = Session {
            recording: None,
            engine: Box::new(engine),
            base: profile,
            layers,
            active: Vec::new(),
            view: TrainingView {
                token,
                layers: vec![],
                error: None,
                degrees: [0.; 2],
                presses: 0,
                confirmations: Default::default(),
            },
            pressed: self.status.axes[5] > 0.5,
        };
        session.sync(false);
        self.training = Some(session);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_core::timing::SampleTime;
    fn preview(sensitivity: f32) -> Session {
        let mut p = parse_profile(include_str!("../../../../examples/blank.toml")).unwrap();
        p.gyro.enabled = true;
        p.gyro.sensitivity = sensitivity;
        p.gyro.jsm_response.smoothing_enabled = Some(false);
        Session {
            base: Box::new(p.clone()),
            layers: Default::default(),
            active: vec![],
            recording: None,
            engine: Box::new(Engine::new(p).unwrap()),
            view: TrainingView {
                token: 1,
                layers: vec![],
                error: None,
                degrees: [0.; 2],
                presses: 0,
                confirmations: Default::default(),
            },
            pressed: false,
        }
    }
    #[test]
    fn controller_without_gyro_can_practice_through_both_routes_without_an_output_sink() {
        let (tx, _rx) = mpsc::sync_channel(16);
        let mut runtime = Runtime::new(PathBuf::new(), Publisher(tx), Arc::new(Mutex::new(None)));
        let base = parse_profile(include_str!("../../../../examples/blank.toml")).unwrap();
        runtime.config = Some(RunConfig {
            dualsense_speaker_volume: motion_core::protocol::default_speaker_volume(),
            profile_id: "lab".into(),
            profile: base.clone(),
            profile_file: "lab.toml".into(),
            device_path: "test://pad".into(),
            emit: false,
            auto_hide: false,
            hide_target: None,
            hide_interfaces: vec![],
            flydigi_input: Default::default(),
            steam_controller: false,
            mouse_display_sync: false,
            io_rates: Default::default(),
            bias: [0.; 3],
            sensor_calibration: Default::default(),
        });
        runtime.engine = Some(Engine::new(base.clone()).unwrap());
        runtime.status.state = "observing".into();
        runtime.status.device = Some(Device {
            id: 1,
            name: "synthetic".into(),
            vendor: 0,
            product: 0,
            path: "test://pad".into(),
            gameinput_container: None, apex_input: None,
            origin: InputOrigin::Physical,
            gyro: false,
            gamepad: true,
            accelerometer: false,
            touchpads: 0,
            rumble: false,
            lightbar: false,
            buttons: vec![],
            open_error: None,
        });
        let revision = runtime.status.revision;
        let mut gyro = base.clone();
        gyro.gyro.enabled = true;
        let candidate = Some(Prepared::build(&gyro));
        assert!(runtime
            .train(1, revision, Some(Box::new(gyro)), candidate)
            .is_err());
        for stick in [false, true] {
            let mut p = base.clone();
            if stick {
                p.virtual_gamepad = GamepadTarget::Xbox360;
                p.materialize_gamepad_bindings();
            } else {
                p.stick_mouse.enabled = true;
            }
            let candidate = Some(Prepared::build(&p));
            let token = if stick { 3 } else { 2 };
            runtime
                .train(token, revision, Some(Box::new(p)), candidate)
                .unwrap();
            let ns = token * 100_000_000;
            let time = SampleTime {
                host_ns: ns,
                sensor_ns: ns,
            };
            runtime
                .input_component(
                    InputEvent::Axis {
                        index: 2,
                        value: 25000,
                        time,
                    },
                    false,
                    true,
                )
                .unwrap();
            runtime
                .input(
                    InputEvent::Axis {
                        index: 3,
                        value: -15000,
                        time,
                    },
                    false,
                )
                .unwrap();
            let s = runtime.training.as_mut().unwrap();
            s.advance_input(ns + 1);
            s.output(0.01, ns + 2);
            assert!(
                s.view.degrees[0] > 0. && s.view.degrees[1] < 0.,
                "{:?}",
                s.view.degrees
            );
            assert!(!runtime.status.emitting && runtime.output.is_none());
            assert!(runtime
                .record_practice(token, Box::new(base.clone()))
                .is_err());
            runtime.train(token, revision, None, None).unwrap();
        }
    }
    #[test]
    fn resync_discards_preview_and_invalidates_recording_token() {
        let (tx, _rx) = mpsc::sync_channel(8);
        let mut runtime = Runtime::new(PathBuf::new(), Publisher(tx), Arc::new(Mutex::new(None)));
        runtime.training = Some(preview(1.));
        runtime.begin_input_resync().unwrap();
        assert!(runtime.status_snapshot().training.is_none());
        assert!(runtime.record_practice(1, preview(1.).base).is_err());
    }
    #[test]
    fn training_virtual_camera_uses_forward_curve_and_y_up() {
        let mut s = preview(1.);
        let mut p = (*s.base).clone();
        p.virtual_gamepad = GamepadTarget::Xbox360;
        p.gyro.stick_full_scale_dps = 300.;
        p.gyro.jsm_response.right_unpower = 2.;
        s.engine = Box::new(Engine::new(p).unwrap());
        s.engine.frame.pad = Some(motion_core::engine::PadState {
            right_y: 16384,
            ..Default::default()
        });
        let [x, y] = s.engine.practice_camera_rate();
        assert_eq!(x, 0.);
        assert!((y + 75.).abs() < 0.1, "{y}");
    }
    #[test]
    fn recording_replays_the_same_clock_before_downsampling() {
        let a = preview(1.);
        let b = preview(2.);
        let events = (1..=1001)
            .map(|i| InputEvent::Gyro {
                time: SampleTime {
                    host_ns: i * 1_000_000,
                    sensor_ns: i * 1_000_000,
                },
                value: [0., -1., 0.],
            })
            .collect();
        let r = Recording {
            start: Instant::now(),
            publisher: Publisher(mpsc::sync_channel(1).0),
            profiles: [a.base, b.base],
            events,
            bias: [0.; 3],
            calibration: Default::default(),
            identity: (0, 0),
        };
        let v = r.compare().unwrap();
        assert_eq!(v["samples"], 1001);
        for (i, p) in v["paths"].as_array().unwrap().iter().enumerate() {
            assert_eq!(p["integrated"], 1000);
            let points = p["path"].as_array().unwrap();
            assert!(points.len() <= 501);
            let x = points.last().unwrap()[1].as_f64().unwrap().abs();
            assert!((x - ((i + 1) as f64).to_degrees()).abs() < 0.1);
        }
    }
    #[test]
    fn training_integrates_every_sample_and_counts_short_trigger_edges() {
        let mut a = preview(1.);
        let mut b = preview(2.);
        for i in 1..=101 {
            let ns = i * 1_000_000;
            let time = SampleTime {
                host_ns: ns,
                sensor_ns: ns,
            };
            let event = InputEvent::Gyro {
                time,
                value: [0., -1., 0.],
            };
            a.sample(&event);
            b.sample(&event);
            if i % 50 == 0 {
                for value in [22000, 24000, 0] {
                    a.sample(&InputEvent::Axis {
                        time,
                        index: 5,
                        value,
                    });
                }
            }
        }
        assert_eq!(a.view.presses, 2);
        assert!(a.view.confirmations[0][0].abs() < a.view.confirmations[1][0].abs());
        assert_eq!(a.engine.clock.stats.integrated, 100);
        let x = a.view.degrees[0].abs();
        assert!((x - 0.1_f64.to_degrees()).abs() < 0.05, "{x}");
        assert!((b.view.degrees[0].abs() - 2. * x).abs() < 0.01);
    }
}
