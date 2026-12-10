//! Keep parsing, validation, filter construction and layer preparation off
//! the mapping thread. Only the runtime may attach hardware or inherit presses.
use super::{Command, Control, Engine, Profile, Request};
use anyhow::Result;
use motion_core::layers::LayerActivation;
use std::{sync::Arc, time::Instant};

pub(super) struct Prepared {
    pub engine: Engine,
    pub layers: LayerActivation,
    pub identity: Arc<[u8]>,
    pub elapsed_us: u64,
}

impl Prepared {
    pub fn build(profile: &Profile) -> Result<Box<Self>> {
        let began = Instant::now();
        // Engine::from_base_profile validates a stripped profile. Validate the
        // full layer stack separately before replacing any live state.
        if !profile.layers.is_empty() || profile.layer_reset_input.is_some() {
            let mut full = profile.clone();
            full.materialize_gamepad_bindings();
            full.validate()?;
        }
        let engine = Engine::from_base_profile(profile)?;
        let mut layers = LayerActivation::default();
        layers.prepare(profile)?;
        let identity = serde_json::to_vec(profile)?.into();
        Ok(Box::new(Self {
            engine,
            layers,
            identity,
            elapsed_us: began.elapsed().as_micros() as u64,
        }))
    }
}

pub(super) type Candidate = Option<Result<Box<Prepared>>>;

pub(super) struct Ready {
    pub control: Control,
    pub candidate: Candidate,
}

impl Control {
    pub(super) fn prepare(self) -> Ready {
        let profile = match &self {
            Control::Request(Request {
                command: Command::Start { config },
                ..
            }) => Some(&config.profile),
            Control::Request(Request {
                command: Command::Apply { profile, .. } | Command::ApplyCursor { profile, .. },
                ..
            }) => Some(profile.as_ref()),
            Control::Reload { result, .. } => result.as_ref().as_ref().ok(),
            _ => None,
        };
        let candidate = profile.map(Prepared::build);
        Ready {
            control: self,
            candidate,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_candidate_owns_a_fresh_engine_and_invalid_settings_never_reach_commit() {
        let profile = motion_core::storage::decode_profile(include_str!(
            "../../../../examples/keyboard-mouse.toml"
        ))
        .unwrap();
        let expected = serde_json::to_vec(&profile).unwrap();
        let mut invalid = profile.clone();
        invalid.gyro.sensitivity = f32::NAN;
        let prepared = std::thread::spawn(move || Prepared::build(&profile))
            .join()
            .unwrap()
            .unwrap();
        assert_eq!(prepared.identity.as_ref(), expected.as_slice());
        assert_eq!(prepared.engine.gyro_events, 0);
        assert!(Prepared::build(&invalid).is_err());
    }
}
