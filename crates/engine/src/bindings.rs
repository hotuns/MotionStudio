//! Small, backwards-compatible chord expressions used by game actions.
pub const MAX_CHORD: usize = 4;
fn parts(value: &str) -> Option<Vec<&str>> {
    unique_parts(value, '+')
}
pub(crate) fn unique_parts(value: &str, separator: char) -> Option<Vec<&str>> {
    let values: Vec<_> = value.split(separator).map(str::trim).collect();
    if values.is_empty()
        || values.len() > MAX_CHORD
        || values.iter().any(|v| v.is_empty())
        || values
            .iter()
            .enumerate()
            .any(|(i, v)| values[..i].contains(v))
    {
        return None;
    }
    Some(values)
}
/// Alternatives may include opposite directions, unlike simultaneous chords.
pub(crate) fn gyro_inputs(value: &str) -> Option<Vec<&str>> {
    if value.contains('|') {
        let inputs = unique_parts(value, '|')?;
        inputs.iter().all(|v| crate::profile::input_pin(v).is_some()).then_some(inputs)
    } else {
        input_chord(value)
    }
}
pub fn input_chord(value: &str) -> Option<Vec<&str>> {
    let p = parts(value)?;
    if p.iter().any(|v| crate::profile::input_pin(v).is_none()) {
        return None;
    }
    compatible_inputs(&p).then_some(p)
}
pub(crate) fn compatible_inputs(p: &[&str]) -> bool {
    for pair in [
        ["left_stick_up", "left_stick_down"],
        ["left_stick_left", "left_stick_right"],
        ["right_stick_up", "right_stick_down"],
        ["right_stick_left", "right_stick_right"],
        ["dpad_up", "dpad_down"],
        ["dpad_left", "dpad_right"],
    ] {
        if pair.iter().all(|v| p.contains(v)) {
            return false;
        }
    }
    // The whole outer ring can be held together with its active sector.
    for zones in &crate::profile::STICK_ZONE_PINS {
        let sectors = zones[2..].iter().filter(|pin| p.contains(pin)).count();
        if sectors > 1 || (p.contains(&zones[0]) && (sectors > 0 || p.contains(&zones[1]))) {
            return false;
        }
    }
    true
}
pub fn valid_button(value: &str) -> bool {
    value
        .strip_prefix("key:")
        .is_some_and(crate::profile::valid_key)
        || matches!(
            value,
            "mouse:left" | "mouse:right" | "mouse:middle" | "mouse:x1" | "mouse:x2"
        )
}
pub fn wheel_delta(value: &str) -> Option<[i32; 2]> {
    Some(match value {
        "wheel:up" => [0, 1],
        "wheel:down" => [0, -1],
        "wheel:left" => [-1, 0],
        "wheel:right" => [1, 0],
        _ => return None,
    })
}
pub fn output_chord(value: &str) -> Option<Vec<&str>> {
    checked_outputs(value, false)
}

pub fn action_outputs(value: &str) -> Option<Vec<&str>> {
    checked_outputs(value, true)
}

pub(crate) fn pad_output_pin(value: &str) -> Option<&str> {
    crate::gamepad_bindings::output_pin(value.strip_prefix("pad:")?)
}

fn checked_outputs(value: &str, allow_pad: bool) -> Option<Vec<&str>> {
    let p = parts(value)?;
    if p.iter()
        .any(|v| !valid_button(v) && wheel_delta(v).is_none() && !(allow_pad && (pad_output_pin(v).is_some() || crate::layers::operation(v).is_some())))
        || p.iter().filter(|v| wheel_delta(v).is_some()).count() > 1
    {
        return None;
    }
    Some(p)
}
pub fn modifier(value: &str) -> bool {
    value
        .strip_prefix("key:")
        .and_then(crate::keyboard::key)
        .is_some_and(|key| key.modifier != 0)
}
/// Main buttons release before modifiers; modifiers press before main buttons.
pub fn button_order(keys: &std::collections::BTreeSet<String>, down: bool) -> Vec<String> {
    let mut keys: Vec<_> = keys.iter().cloned().collect();
    keys.sort_by_key(|v| u8::from(modifier(v) != down));
    keys
}
