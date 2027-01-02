use motion_core::{
    engine::{Engine, InputEvent},
    profile::Profile,
    timing::SampleTime,
};

fn make() -> Engine {
    let mut p: Profile = serde_json::from_value(serde_json::json!({
        "schema_version":1,"name":"wheel","virtual_gamepad":"xbox_360",
        "gyro":{"enabled":false},"radial_menus":[{"button":"south","left":false,
          "slots":[{"label":"Up","output":"key:SPACE+mouse:left"},{"label":"","output":"pad:east"},
                   {"label":"","output":"wheel:down"},{"label":"","output":""}]}]
    }))
    .unwrap();
    p.gyro.enabled = false;
    Engine::new(p).unwrap()
}
fn time(n: u64) -> SampleTime {
    SampleTime {
        host_ns: n * 1_000_000,
        sensor_ns: 0,
    }
}
fn button(n: u64, down: bool) -> InputEvent {
    InputEvent::Button {
        index: 0,
        down,
        time: time(n),
    }
}
fn axis(n: u64, index: u8, value: i16) -> InputEvent {
    InputEvent::Axis {
        index,
        value,
        time: time(n),
    }
}

#[test]
fn left_stick_tracks_all_clockwise_sector_centers_without_taking_right_stick() {
    for count in [4, 6, 8, 12] {
        let mut p = make().profile.clone();
        let m = &mut p.radial_menus[0];
        m.left = true;
        m.slots.resize(count, m.slots[0].clone());
        let mut e = Engine::new(p).unwrap();
        e.process(&button(1, true));
        e.process(&axis(2, 2, 28000));
        assert_ne!(e.frame.pad.unwrap().right_x, 0);
        for i in 0..count {
            let a = std::f32::consts::TAU * i as f32 / count as f32;
            let t = 3 + 2 * i as u64;
            e.process(&axis(t, 0, (a.sin() * 29000.) as i16));
            e.process(&axis(t + 1, 1, (-a.cos() * 29000.) as i16));
            assert_eq!(e.radial_selection(), Some((0, Some(i))));
            assert_eq!(e.frame.pad.unwrap().left_x, 0);
            assert_eq!(e.frame.pad.unwrap().left_y, 0);
        }
    }
}

#[test]
fn release_selects_one_pulse_and_neutral_rearms_stick() {
    let mut e = make();
    e.process(&button(1, true));
    e.process(&axis(2, 3, -30000));
    assert_eq!(e.radial_view().unwrap().selected, Some(0));
    assert_eq!(e.frame.pad.unwrap().right_y, 0);
    assert_eq!(e.frame.pad.unwrap().buttons, 0);
    e.process(&button(3, false));
    assert!(e.radial_view().is_none());
    assert!(e.frame.held.contains("key:SPACE") && e.frame.held.contains("mouse:left"));
    e.advance_input(80_000_000);
    assert!(e.frame.held.is_empty());
    e.process(&axis(81, 3, -20000));
    assert_eq!(e.frame.pad.unwrap().right_y, 0);
    e.process(&axis(82, 3, 0));
    e.process(&axis(83, 3, -24000));
    assert_ne!(e.frame.pad.unwrap().right_y, 0);
}
#[test]
fn snapshots_center_and_reset_never_commit() {
    let mut e = make();
    e.process_snapshot(&button(1, true));
    e.process(&button(2, true));
    assert!(e.radial_view().is_none());
    e.process(&button(3, false));
    e.process(&button(4, true));
    e.process(&axis(5, 3, -25000));
    e.process(&axis(6, 3, 0));
    assert_eq!(e.radial_view().unwrap().selected, None);
    e.process(&button(7, false));
    assert!(e.frame.held.is_empty());
    e.process(&button(8, true));
    e.process(&axis(9, 3, -25000));
    e.reset();
    e.process(&button(10, false));
    assert!(e.frame.held.is_empty() && e.radial_view().is_none());
}
#[test]
fn staged_axis_pad_and_scroll() {
    let mut e = make();
    e.process(&button(1, true));
    e.stage_stick_axis(2, 30000, 2_000_000);
    e.process(&axis(2, 3, 0));
    assert_eq!(e.radial_view().unwrap().selected, Some(1));
    e.process(&button(3, false));
    assert_ne!(e.frame.pad.unwrap().buttons, 0);
    e.advance_input(80_000_000);
    assert_eq!(e.frame.pad.unwrap().buttons, 0);
    e.process(&axis(81, 2, 0));
    e.process(&button(82, true));
    e.process(&axis(83, 3, 28000));
    e.process(&button(84, false));
    assert_eq!(e.frame.scroll, [0, -1]);
    e.advance_input(85_000_000);
    assert_eq!(e.frame.scroll, [0; 2]);
}
#[test]
fn validation_rejects_invalid_geometry_commands_and_conflicting_openers() {
    let mut p = make().profile;
    let mut m = p.radial_menus[0].clone();
    p.radial_menus.push(m.clone());
    assert!(p.validate().is_err());
    p.radial_menus.pop();
    p.radial_menus[0].slots.pop();
    assert!(p.validate().is_err());
    m.slots[0].output = "key:BAD_KEY".into();
    p.radial_menus[0] = m;
    assert!(p.validate().is_err());
}
