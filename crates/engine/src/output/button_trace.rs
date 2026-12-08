use super::{Dispatcher, Sink};
use crate::{flex_output::PAD_BUTTONS, profile::BUTTON_PINS};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, collections::VecDeque, time::Instant};

const EDGE_LIMIT: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PadButtonSource {
    Physical,
    Snapshot,
    Submitted,
    Reset,
}

/// Both sides use the same pin names and dispatcher clock. A submission
/// records a successful sink call, without assuming the game consumed it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PadButtonEdge {
    pub elapsed_us: u64,
    pub source: PadButtonSource,
    pub pin: Cow<'static, str>,
    pub down: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sdl_timestamp_us: Option<u64>,
}

pub(super) struct ButtonTrace {
    start: Instant,
    revision: u64,
    edges: VecDeque<PadButtonEdge>,
}

impl ButtonTrace {
    fn push(
        &mut self,
        source: PadButtonSource,
        pin: &'static str,
        down: bool,
        host_ns: Option<u64>,
    ) {
        self.revision = self.revision.wrapping_add(1);
        if self.edges.len() == EDGE_LIMIT {
            self.edges.pop_front();
        }
        self.edges.push_back(PadButtonEdge {
            elapsed_us: self.start.elapsed().as_micros() as u64,
            source,
            pin: Cow::Borrowed(pin),
            down,
            sdl_timestamp_us: host_ns.map(|ns| ns / 1000),
        });
    }
}

impl<S: Sink> Dispatcher<S> {
    pub fn enable_pad_button_trace(&mut self) {
        self.button_trace = Some(ButtonTrace {
            start: Instant::now(),
            revision: 0,
            edges: VecDeque::with_capacity(EDGE_LIMIT),
        });
    }

    pub fn record_pad_input(&mut self, index: u8, down: bool, host_ns: Option<u64>) {
        if let (Some(trace), Some(&pin)) = (&mut self.button_trace, BUTTON_PINS.get(index as usize))
        {
            let source = if host_ns.is_some() {
                PadButtonSource::Physical
            } else {
                PadButtonSource::Snapshot
            };
            trace.push(source, pin, down, host_ns);
        }
    }

    pub(super) fn record_pad_submission(&mut self, next: u16, source: PadButtonSource) {
        let changed = self.pad.map_or(0, |pad| pad.buttons) ^ next;
        if changed == 0 {
            return;
        }
        if let Some(trace) = &mut self.button_trace {
            for &(pin, bit) in PAD_BUTTONS {
                if changed & bit != 0 {
                    trace.push(source, pin, next & bit != 0, None);
                }
            }
        }
    }

    pub fn pad_button_revision(&self) -> u64 {
        self.button_trace.as_ref().map_or(0, |trace| trace.revision)
    }

    pub fn pad_button_edges(&self) -> Vec<PadButtonEdge> {
        self.button_trace
            .as_ref()
            .map(|trace| trace.edges.iter().cloned().collect())
            .unwrap_or_default()
    }
}
