use motion_core::{
    engine::{Engine, InputEvent},
    profile::{GamepadTarget, Profile},
    storage::parse_profile,
    timing::SampleTime,
    touchpad::{
        steam::{Mode, Settings},
        zones,
    },
};

fn time(ms: u64) -> SampleTime {
    SampleTime {
        host_ns: ms * 1_000_000,
        sensor_ns: 0,
    }
}
fn touch(ms: u64, pad: u8, x: f32, pressure: f32) -> InputEvent {
    InputEvent::Touch {
        time: time(ms),
        pad,
        finger: 0,
        active: x >= 0.,
        x,
        y: 0.5,
        pressure,
    }
}
fn button(ms: u64, index: u8, down: bool) -> InputEvent {
    InputEvent::Button {
        time: time(ms),
        index,
        down,
    }
}
fn profile(modes: [Mode; 2]) -> Profile {
    let mut p = parse_profile(include_str!("../../../examples/blank.toml")).unwrap();
    p.touchpad.steam = Some(Settings {
        modes,
        ..Default::default()
    });
    p
}
fn prepare(p: Profile, steam: bool) -> Engine {
    let mut engine = Engine::new(p).unwrap();
    engine.set_steam_controller(steam);
    engine.set_touchpad_count(2);
    engine.advance_input(1_000_000);
    engine
}

#[test]
fn simultaneous_swipes_stay_on_their_own_pad() {
    let p = profile([Mode::Swipe; 2]);
    let mut e = prepare(p.clone(), true);
    e.process(&touch(10, 0, 0.4, 0.));
    e.process(&touch(11, 1, 0.5, 0.));
    e.process(&touch(20, 0, 0.8, 0.));
    e.process(&touch(21, 1, 0.1, 0.));
    for key in ["touch1_swipe_right", "touch2_swipe_left"] {
        assert_eq!(e.input_value(key), 1., "{key}")
    }
    for key in [
        "touch2_swipe_right",
        "touch1_swipe_left",
        "touch_swipe_right",
        "touch1",
        "touch2",
    ] {
        assert_eq!(e.input_value(key), 0., "{key}")
    }
    e.process(&touch(30, 0, -1., 0.));
    assert_eq!(e.input_value("touch1_swipe_right"), 0.);
    assert_eq!(e.input_value("touch2_swipe_left"), 1.);
    e.process(&touch(31, 1, -1., 0.));
    assert_eq!(e.input_value("touch2_swipe_left"), 0.);
    let mut generic = prepare(p, false);
    generic.process(&touch(10, 0, 0.4, 0.));
    generic.process(&touch(20, 0, 0.8, 0.));
    assert_eq!(generic.input_value("touch_swipe_right"), 1.);
    assert_eq!(generic.input_value("touch1_swipe_right"), 0.);
}

#[test]
fn two_zone_owners_do_not_mask_caps_or_each_other() {
    let mut p = profile([Mode::Zones; 2]);
    let layout = zones::Layout {
        enabled: true,
        columns: vec![0.5],
        rows: vec![],
        modes: vec![zones::Mode::Touch; 2],
    };
    p.touchpad.steam.as_mut().unwrap().layouts = [layout.clone(), layout];
    let mut e = prepare(p, true);
    e.process(&touch(10, 0, 0.3, 0.2));
    e.process(&touch(11, 1, 0.7, 0.55));
    e.process(&button(12, 21, true));
    e.process(&button(13, 28, true));
    e.process(&touch(14, 1, 0.2, 0.67));
    for k in [
        "touch1_zone_1",
        "touch2_zone_2",
        "touch2_zone_press_2",
        "grip_l",
    ] {
        assert_eq!(e.input_value(k), 1., "{k}")
    }
    for k in [
        "touch1_zone_press_1",
        "touch2_zone_1",
        "touch2",
        "misc2",
        "grip_r",
    ] {
        assert_eq!(e.input_value(k), 0., "{k}")
    }
    e.process(&button(16, 21, false));
    assert_eq!(e.input_value("touch2_zone_press_2"), 0.);
    assert_eq!(e.input_value("touch1_zone_1"), 1.);
}

#[test]
fn pressure_only_contributes_on_the_configured_native_pad() {
    let mut p = profile([Mode::Trigger, Mode::Buttons]);
    p.virtual_gamepad = GamepadTarget::Xbox360;
    for native in [false, true] {
        let mut e = prepare(p.clone(), native);
        e.process(&touch(10, 0, 0.5, 0.6));
        e.process(&touch(11, 1, 0.5, 0.7));
        e.process(&button(12, 21, true));
        assert_eq!(e.input_value("touch2"), 1.);
        assert_eq!(e.input_value("misc2"), 1.);
        assert_eq!(
            e.frame.pad.unwrap().left_trigger,
            if native { 153 } else { 0 }
        );
        assert_eq!(e.frame.pad.unwrap().right_trigger, 0);
        e.process(&touch(13, 0, -1., 0.6));
        assert_eq!(e.frame.pad.unwrap().left_trigger, 0);
    }
    p.touchpad.steam.as_mut().unwrap().force[0] = 1.001;
    assert!(Engine::new(p).is_err());
}

#[test]
fn jsm_capacitive_names_do_not_replace_prior_misc_bindings() {
    use motion_core::jsm_import::{import, input};
    assert_eq!(input("LTOUCH"), Some("cap_l"));
    assert_eq!(input("RTOUCH"), Some("cap_r"));
    assert_eq!(input("MISC3"), Some("misc3"));
    let result = import(
        "LEFT_TOUCHPAD_MODE = MOUSE\nRIGHT_TOUCHPAD_MODE = MOUSE\nRTOUCH = E\n",
        "sc2.txt",
    )
    .unwrap();
    assert_eq!(
        result.profile.touchpad.steam.unwrap().modes,
        [Mode::Mouse; 2]
    );
    assert!(result.profile.actions.iter().any(|a| a.input == "cap_r"));
}

#[test]
fn sc2_settings_survive_profile_file_and_json_round_trips() {
    for modes in [
        [Mode::Buttons; 2],
        [Mode::Zones, Mode::Trigger],
        [Mode::Swipe, Mode::Mouse],
    ] {
        let mut p = profile(modes);
        let sc = p.touchpad.steam.as_mut().unwrap();
        sc.layouts[0].columns = vec![0.42];
        sc.layouts[0].modes[1] = zones::Mode::Swipe;
        sc.click[1] = true;
        sc.force[0] = 0.36;
        let data = toml::to_string_pretty(&p).unwrap();
        let roundtrip = parse_profile(&data).unwrap();
        assert_eq!(roundtrip.touchpad.steam, p.touchpad.steam);
        let json = serde_json::to_string(&roundtrip).unwrap();
        assert_eq!(
            serde_json::from_str::<Profile>(&json)
                .unwrap()
                .touchpad
                .steam,
            p.touchpad.steam
        );
    }
}
