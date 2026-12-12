use motion_core::{
    engine::{Engine, InputEvent},
    layers::{self, Layer},
    profile::{Action, Trigger},
    storage::parse_profile,
    timing::SampleTime,
};
fn profile() -> motion_core::profile::Profile {
    parse_profile(include_str!("../../../examples/blank.toml")).unwrap()
}
fn action(mode: Trigger) -> Action {
    Action {
        id: None,
        cycle: false,
        name: "test".into(),
        input: "south".into(),
        output: "key:SPACE".into(),
        threshold: 0.5,
        repeat_ms: None,
        trigger: mode,
        trigger_ms: 100,
        sustain: true,
        turbo_ms: None,
        allow_simultaneous: false,
        haptic: Default::default(), layer_cues: Default::default(),
        chord_wait_ms: 80,
        toggle: false,
    }
}
fn button(down: bool) -> InputEvent {
    button_at(down, 1)
}
fn button_at(down: bool, host_ns: u64) -> InputEvent {
    InputEvent::Button {
        time: SampleTime {
            host_ns,
            sensor_ns: host_ns,
        },
        index: 0,
        down,
    }
}
fn configured(mode: Trigger) -> Engine {
    let mut p = profile();
    p.actions = vec![action(mode)];
    Engine::new(p).unwrap()
}
fn held(e: &Engine) -> bool {
    e.frame.held.contains("key:SPACE")
}
#[test]
fn long_press_waits_then_holds_and_early_release_never_fires() {
    let mut e = configured(Trigger::Long);
    e.process(&button(true));
    assert!(!held(&e));
    e.advance(0.04, 0);
    e.process(&button(false));
    assert!(!held(&e));
    e.process(&button(true));
    for _ in 0..3 {
        e.advance(0.04, 0);
    }
    assert!(held(&e));
    e.advance(0.04, 0);
    assert!(held(&e));
    e.process(&button(false));
    assert!(!held(&e));
}
#[test]
fn a_queued_release_selects_only_one_side_of_the_long_press_boundary() {
    const START: u64 = 1_000_000_000;
    const DEADLINE: u64 = START + 100_000_000;
    for mode in [Trigger::Down, Trigger::OnPress, Trigger::Short] {
        let mut p = profile();
        let mut long = action(Trigger::Long);
        long.output = "key:E".into();
        p.actions = vec![action(mode), long];

        for (release, expected) in [(DEADLINE - 1, "key:SPACE"), (DEADLINE, "key:E")] {
            let mut e = Engine::new(p.clone()).unwrap();
            assert!(e.process(&button_at(true, START)).held.is_empty());
            // The output clock can pass the deadline before SDL's release is drained.
            assert!(e.advance_output(0.002, DEADLINE + 1).held.is_empty());
            let frame = e.process(&button_at(false, release));
            assert_eq!(frame.held.len(), 1);
            assert!(frame.held.contains(expected));
            e.advance_input(DEADLINE + 101_000_000);
            assert!(e.frame.held.is_empty());
        }
    }
}
#[test]
fn a_new_press_cancels_the_withheld_replay_and_can_reach_long_on_the_input_clock() {
    let mut p = profile();
    let mut long = action(Trigger::Long);
    long.output = "key:E".into();
    p.actions = vec![action(Trigger::Down), long];
    let mut e = Engine::new(p).unwrap();
    e.process(&button_at(true, 1_000_000));
    assert!(e
        .process(&button_at(false, 51_000_000))
        .held
        .contains("key:SPACE"));
    assert!(e.process(&button_at(true, 52_000_000)).held.is_empty());
    assert!(!e.advance_input(151_999_999));
    assert!(e.advance_input(152_000_000));
    assert_eq!(e.frame.held.len(), 1);
    assert!(e.frame.held.contains("key:E"));
    assert!(e.process(&button_at(false, 160_000_000)).held.is_empty());
}
#[test]
fn double_press_holds_second_press_beyond_recognition_window_and_releases() {
    let mut e = configured(Trigger::Double);
    e.process(&button(true));
    e.advance(0.02, 0);
    e.process(&button(false));
    e.advance(0.02, 0);
    assert!(!held(&e));
    e.process(&button(true));
    assert!(held(&e));
    for _ in 0..8 {
        e.advance(0.04, 0);
    }
    assert!(held(&e));
    e.process(&button(false));
    assert!(!held(&e));
}
#[test]
fn double_press_expiry_and_reconnect_snapshot_cannot_start_a_gesture() {
    let mut e = configured(Trigger::Double);
    e.process(&button(true));
    e.process(&button(false));
    for _ in 0..4 {
        e.advance(0.04, 0);
    }
    e.process(&button(true));
    assert!(!held(&e));
    e.reset();
    e.process_snapshot(&button(true));
    for _ in 0..4 {
        e.advance(0.04, 0);
    }
    e.process(&button(false));
    assert!(!held(&e));
    e.process(&button(true));
    assert!(!held(&e));
}
#[test]
fn start_release_short_and_turbo_emit_bounded_outputs() {
    let mut e = configured(Trigger::OnPress);
    e.process(&button(true));
    assert!(held(&e));
    for _ in 0..3 {
        e.advance(0.04, 0);
    }
    assert!(!held(&e));
    let mut e = configured(Trigger::OnRelease);
    e.process(&button(true));
    assert!(!held(&e));
    e.process(&button(false));
    assert!(held(&e));
    for _ in 0..3 {
        e.advance(0.04, 0);
    }
    assert!(!held(&e));
    let mut e = configured(Trigger::Short);
    e.process(&button(true));
    e.advance(0.04, 0);
    e.process(&button(false));
    assert!(held(&e));
    e.advance(0.05, 0);
    assert!(!held(&e));
    let mut p = profile();
    let mut a = action(Trigger::Down);
    a.turbo_ms = Some(100);
    p.actions.push(a);
    let mut e = Engine::new(p).unwrap();
    e.process(&button(true));
    assert!(held(&e));
    e.advance(0.05, 0);
    assert!(!held(&e));
    e.process(&button(false));
    assert!(!held(&e));
}
#[test]
fn outer_ring_is_radial_has_hysteresis_and_inner_excludes_neutral() {
    let mut p = profile();
    p.input.deadzone_left = Some(0.); // Isolate native ring geometry from source calibration.
    let mut a = action(Trigger::Down);
    a.input = "left_stick_outer".into();
    p.actions.push(a);
    let mut e = Engine::new(p).unwrap();
    let axis = |index, value| InputEvent::Axis {
        time: SampleTime {
            host_ns: 1,
            sensor_ns: 1,
        },
        index,
        value,
    };
    e.process(&axis(0, 20000));
    assert!(!held(&e));
    e.process(&axis(1, 20000));
    assert!(held(&e));
    e.process(&axis(0, 28000));
    e.process(&axis(1, 0));
    assert!(held(&e));
    e.process(&axis(0, 26600));
    assert!(held(&e));
    e.process(&axis(0, 25000));
    assert!(!held(&e));
    let mut p = profile();
    let mut a = action(Trigger::Down);
    a.input = "left_stick_inner".into();
    p.actions.push(a);
    let mut e = Engine::new(p).unwrap();
    assert!(!held(&e));
    e.process(&axis(0, 10000));
    assert!(held(&e));
    e.process(&axis(0, 0));
    assert!(!held(&e));
}
#[test]
fn layers_merge_only_overrides_preserve_inheritance_and_roundtrip_nullable_fields() {
    let mut p = profile();
    p.actions.push(action(Trigger::Down));
    p.layers.push(Layer {
        activation_threshold: 0.5,
        activation_hysteresis: 0.1,
        activation_mode: Default::default(),
        exit_input: None,
        id: "ads".into(),
        name: "ADS".into(),
        input: "left_shoulder".into(),
        settings: serde_json::from_value(
            serde_json::json!({"gyro":{"sensitivity":0.5,"pause_input":{"clear":true}}}),
        )
        .unwrap(),
        actions: vec![],
        patch: None,
        disabled_inputs: vec![],
    });
    p.validate().unwrap();
    let active = layers::resolve(&p, &[0]).unwrap();
    assert_eq!(active.gyro.sensitivity, 0.5);
    assert_eq!(active.actions.len(), 1);
    assert!(active.gyro.pause_input.is_none());
    assert_eq!(active.virtual_gamepad, p.virtual_gamepad);
    let text = toml::to_string_pretty(&p).unwrap();
    let loaded = parse_profile(&text).unwrap();
    assert_eq!(
        layers::resolve(&loaded, &[0]).unwrap().gyro.sensitivity,
        0.5
    );
    p.layers[0]
        .settings
        .insert("virtual_gamepad".into(), serde_json::json!("dualshock_4"));
    assert!(p.validate().is_err());
}
#[test]
fn layer_validation_rejects_conflicts_hidden_by_a_later_override() {
    let mut p = profile();
    p.gyro.acceleration.start_dps = 10.;
    p.gyro.acceleration.full_dps = 100.;
    for (id, patch) in [
        (
            "slow",
            serde_json::json!({"gyro":{"acceleration":{"start_dps":80}}}),
        ),
        (
            "fast",
            serde_json::json!({"gyro":{"acceleration":{"full_dps":50}}}),
        ),
        (
            "last",
            serde_json::json!({"gyro":{"acceleration":{"full_dps":150}}}),
        ),
    ] {
        p.layers.push(Layer {
            id: id.into(),
            name: id.into(),
            input: "left_shoulder".into(),
            activation_threshold: 0.5,
            activation_hysteresis: 0.1,
            activation_mode: Default::default(),
            exit_input: None,
            settings: serde_json::from_value(patch).unwrap(),
            actions: vec![],
            patch: None,
            disabled_inputs: vec![],
        });
    }
    for active in [&[0][..], &[1], &[2], &[0, 1, 2]] {
        layers::resolve(&p, active).unwrap().validate().unwrap();
    }
    let error = p.validate().unwrap_err();
    assert!(error.to_string().contains("slow + fast"));
}
#[test]
fn shipped_hold_layer_example_loads_with_inherited_aim_and_distinct_activators() {
    let profile = parse_profile(include_str!("../../../examples/hold-layer.toml")).unwrap();
    let active = layers::resolve(&profile, &[0]).unwrap();
    assert_eq!(profile.gyro.sensitivity, 2.);
    assert_eq!(active.gyro.sensitivity, 0.55);
    assert_eq!(active.actions, profile.actions);
    assert!(active.actions.iter().any(|a| a.output == "mouse:right"));
    assert!(active.actions.iter().any(|a| a.trigger == Trigger::Short));
    assert!(active.actions.iter().any(|a| a.trigger == Trigger::Long));
}
#[test]
fn layer_sensitivity_change_preserves_long_press_progress_and_sample_clock() {
    let mut p = profile();
    p.actions.push(action(Trigger::Long));
    p.gyro.enabled = true;
    p.gyro.activation = "always".into();
    p.gyro.smoothing_ms = 0.;
    p.gyro.noise_threshold = 0.;
    p.gyro.motion.noise_gate = 0.;
    p.gyro.acceleration.fast_multiplier = 1.;
    let mut e = Engine::new(p.clone()).unwrap();
    e.process(&button(true));
    e.advance_input(80_000_001);
    let gyro = |ns| InputEvent::Gyro {
        time: SampleTime {
            host_ns: ns,
            sensor_ns: ns,
        },
        value: [0.1, 0.2, 0.3],
    };
    e.process(&gyro(1_000_000));
    let before = e.process(&gyro(3_000_000)).mouse_delta;
    assert!(before.iter().any(|v| v.abs() > 0.));
    p.gyro.sensitivity *= 0.5;
    e.apply_layer(p).unwrap();
    let after = e.process(&gyro(5_000_000)).mouse_delta;
    for (before, after) in before.into_iter().zip(after) {
        assert!(
            (after - before * 0.5).abs() < 1e-4,
            "lost or replayed gyro interval: {before} -> {after}"
        );
    }
    e.advance_input(110_000_001);
    assert!(held(&e));
}
#[test]
fn action_overrides_do_not_replay_held_buttons_and_inherited_wheel_pulses_survive_switch() {
    let mut p = profile();
    let mut wheel = action(Trigger::Down);
    wheel.input = "left_shoulder".into();
    wheel.output = "wheel:down".into();
    p.actions = vec![wheel, action(Trigger::Down)];
    let mut e = Engine::new(p.clone()).unwrap();
    let lb = InputEvent::Button {
        time: SampleTime {
            host_ns: 1,
            sensor_ns: 1,
        },
        index: 9,
        down: true,
    };
    e.process(&lb);
    assert_eq!(e.frame.scroll, [0, -1]);
    p.actions[1].output = "key:E".into();
    e.apply_layer(p.clone()).unwrap();
    assert_eq!(e.frame.scroll, [0, -1]);
    e.advance(0.01, 0);
    assert_eq!(e.frame.scroll, [0, 0]);
    e.process(&button(true));
    p.actions[1].output = "wheel:up".into();
    e.apply_layer(p).unwrap();
    assert!(e.frame.held.is_empty());
    assert_eq!(e.frame.scroll, [0, 0]);
    e.process(&button(false));
    e.process(&button(true));
    assert_eq!(e.frame.scroll, [0, 1]);
}
#[test]
fn rebound_filter_releases_suppression_even_without_another_axis_change() {
    let mut p = profile();
    p.stick_deadzone = 0.;
    p.stick_rebound_ms = Some(40);
    let mut a = action(Trigger::Down);
    a.input = "left_stick_left".into();
    a.threshold = 0.05;
    p.actions.push(a);
    let mut e = Engine::new(p).unwrap();
    let axis = |ns, value| InputEvent::Axis {
        time: SampleTime {
            host_ns: ns,
            sensor_ns: ns,
        },
        index: 0,
        value,
    };
    e.process(&axis(1_000_000, 30000));
    e.process(&axis(15_000_000, 0));
    e.process(&axis(25_000_000, -6500));
    assert!(!held(&e));
    e.advance(0.035, 60_000_000);
    assert!(held(&e));
    e.process(&axis(65_000_000, 0));
    assert!(!held(&e));
}

#[test]
fn held_layers_follow_entry_order_and_release_independently() {
    let mut p = profile();
    for (id, input) in [("a", "south"), ("b", "east")] {
        let mut key = action(Trigger::Down);
        key.input = input.into();
        key.output = format!("key:SPACE+layer:hold:{id}");
        p.actions.push(key);
        p.layers.push(Layer {
            id: id.into(), name: id.into(), input: String::new(),
            activation_threshold: 0.5, activation_hysteresis: 0.1,
            activation_mode: Default::default(), exit_input: None,
            settings: Default::default(), actions: vec![], disabled_inputs: vec![],
            patch: Some(Default::default()),
        });
    }
    p.validate().unwrap();
    let mut state = layers::LayerActivation::default();
    let mut step = |time, south: bool, east: bool| {
        state.sample_at(&p, true, time, |pin, _| match pin {
            "south" => f32::from(south), "east" => f32::from(east), _ => 0.,
        })
    };
    assert_eq!(step(1, false, true), vec![1]);
    assert_eq!(step(2, true, true), vec![1, 0]);
    assert_eq!(step(3, true, false), vec![0]);
    assert_eq!(step(4, true, true), vec![0, 1]);
    assert!(step(5, false, false).is_empty());
}

fn command(input: &str, output: &str) -> Action {
    Action { input: input.into(), output: output.into(), ..action(Trigger::Down) }
}

fn overlay(id: &str) -> Layer {
    Layer {
        id: id.into(), name: id.into(), input: String::new(),
        activation_threshold: 0.5, activation_hysteresis: 0.1,
        activation_mode: Default::default(), exit_input: None,
        settings: Default::default(), actions: vec![], disabled_inputs: vec![],
        patch: Some(Default::default()),
    }
}

#[test]
fn explicit_layer_commands_and_reset_block_held_sources_until_repress() {
    let mut p = profile();
    p.layers = vec![overlay("a")];
    p.actions = vec![command("south", "layer:on:a"), command("east", "layer:off:a"),
        command("west", "layer:toggle:a"), command("north", "layer:reset"),
        command("left_shoulder", "layer:hold:a"), command("right_shoulder", "layer:hold:a")];
    p.validate().unwrap();
    let mut state = layers::LayerActivation::default();
    let mut step = |pins: &[&str]| !state.sample(&p, true, |pin,_| f32::from(pins.contains(&pin))).is_empty();
    assert!(step(&["south"]));
    assert!(step(&[]));
    assert!(!step(&["east"]));
    assert!(step(&["west"]));
    assert!(step(&["west"]));
    assert!(step(&[]));
    assert!(!step(&["west"]));
    assert!(step(&["left_shoulder", "right_shoulder"]));
    assert!(step(&["right_shoulder"]));
    assert!(!step(&["north", "right_shoulder"]));
    assert!(!step(&["right_shoulder"]));
    assert!(!step(&[]));
    assert!(step(&["right_shoulder"]));
}

#[test]
fn scoped_hold_cycle_releases_on_root_edge_and_survives_toml_roundtrip() {
    let mut p = profile();
    p.layers = vec![overlay("a"),overlay("b")];
    p.actions = vec![command("south", "layer:hold:a")];
    p.layers[0].actions.push(command("east", "layer:hold:b"));
    p.layers[1].actions.push(command("north", "layer:hold:a"));
    let p = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
    let mut state = layers::LayerActivation::default();
    let mut step = |pins: &[&str]| state.sample(&p, true, |pin,_| f32::from(pins.contains(&pin)));
    assert_eq!(step(&["south"]), vec![0]);
    assert_eq!(step(&["south","east"]), vec![0,1]);
    assert_eq!(step(&["south","east","north"]), vec![0,1]);
    assert!(step(&["east","north"]).is_empty());
}

#[test]
fn patch_masks_one_trigger_and_only_one_virtual_destination() {
    use motion_core::profile::GamepadTarget;
    let mut p = profile();
    p.virtual_gamepad = GamepadTarget::Xbox360;
    p.materialize_gamepad_bindings();
    p.actions = vec![Action{id:Some("tap".into()),..action(Trigger::Short)},
        Action{id:Some("hold".into()),..action(Trigger::Long)}];
    let mut layer = overlay("a");
    let patch = layer.patch.as_mut().unwrap();
    patch.removed.push("tap".into());
    patch.removed_pad.push("south:down:south".into());
    p.layers.push(layer);
    let p = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
    let active = layers::resolve(&p, &[0]).unwrap();
    assert_eq!(active.actions, vec![p.actions[1].clone()]);
    let rows = active.gamepad_bindings.unwrap();
    assert!(!rows.iter().any(|b| b.input=="south"));
    assert!(rows.iter().any(|b| b.input=="east"));
}

#[test]
fn cycle_steps_once_per_press_and_releases_only_the_selected_key() {
    let mut p = profile();
    p.actions = vec![Action { cycle:true, ..command("south", "key:1+key:2") }];
    let mut e = Engine::new(parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap()).unwrap();
    for (i,key) in ["key:1","key:2","key:1"].into_iter().enumerate() {
        let now = 1 + i as u64 * 200_000_000;
        e.process(&button_at(true, now));
        e.advance(0.05, 0);
        assert_eq!(e.frame.held.len(),1);
        assert!(e.frame.held.contains(key));
        assert_eq!(e.mapping_status()[0].output, key);
        e.process(&button_at(false, now+100_000_000));
        assert!(e.frame.held.is_empty());
    }
}

#[test]
fn binding_haptic_follows_long_press_decision_and_does_not_repeat_while_held() {
    use motion_core::profile::CueStrength::*;
    let mut p = profile();
    let mut binding = action(Trigger::Long);
    binding.haptic = Medium;
    p.actions.push(binding);
    let mut e = Engine::new(p).unwrap();
    e.process(&button(true));
    assert_eq!(e.pending_haptic, Off);
    e.process(&button(false));
    assert_eq!(e.pending_haptic, Off);
    e.process(&button(true));
    for _ in 0..3 { e.advance(0.04, 0); }
    assert_eq!(std::mem::take(&mut e.pending_haptic), Medium);
    e.advance(0.04, 0);
    e.process(&button(false));
    assert_eq!(e.pending_haptic, Off);
}

#[test]
fn layer_cue_belongs_to_its_command_and_requires_a_changed_layer() {
    use motion_core::profile::{CueStrength, LayerCue};
    let mut p = profile();
    p.layers = vec![overlay("a")];
    let token = "layer:hold:a";
    let mut hold = command("south",token);
    let cue = LayerCue { haptic: CueStrength::Low, show_name: true };
    hold.haptic = CueStrength::High;
    hold.layer_cues.insert(token.into(),cue);
    p.actions = vec![hold, command("east","layer:on:a")];
    let p = parse_profile(&toml::to_string_pretty(&p).unwrap()).unwrap();
    let mut state = layers::LayerActivation::default();
    let mut engine = Engine::new(p.clone()).unwrap();
    engine.process(&button(true));
    assert_eq!(engine.pending_haptic, CueStrength::Off);
    for (pins, expected) in [
        (vec!["south"],cue), (vec!["south"],LayerCue::default()), (vec![],cue),
        (vec!["east"],LayerCue::default()), (vec!["east","south"],LayerCue::default()),
    ] {
        state.sample(&p,true,|pin,_| f32::from(pins.contains(&pin)));
        assert_eq!(state.change_cue,expected);
    }
}
