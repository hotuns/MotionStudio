//! Keep high-rate samples out of the normal Snapshot/overlay/UI event path.
//! Only the dedicated panel pulls point deltas. Export uses the same counters.
use crate::{background, text, AppState};
use motion_core::protocol::{Command, StickTrace};
use serde::Serialize;
use std::{collections::HashSet, path::PathBuf};
use tauri::State;

const MAX_POINTS: usize = 160_000; // 10 s at 8 kHz even with separate X/Y reports
const PAGE: usize = 4096;
type Point = (u32, i16, i16);

#[derive(Default, Clone, Serialize)]
pub struct Metrics {
    samples: usize,
    unique: usize,
    positions: [usize; 2],
    min_step: [Option<u16>; 2],
    min: Option<[i16; 2]>,
    max: Option<[i16; 2]>,
    distance: f64,
    max_gap_us: u32,
    // Consecutive XY distances below 2, 4, 8, 16, 32, 64, 128 and above.
    histogram: [u32; 8],
}

#[derive(Default)]
struct Stage {
    points: Vec<Point>,
    seen: HashSet<[i16; 2]>,
    axes: [HashSet<i16>; 2],
    metrics: Metrics,
}

impl Stage {
    fn append(&mut self, (time, x, y): Point) {
        let xy = [x, y];
        let m = &mut self.metrics;
        if let Some(&(last, a, b)) = self.points.last() {
            if [a, b] == xy {
                return;
            }
            let delta = [x.abs_diff(a), y.abs_diff(b)];
            for (step, d) in m.min_step.iter_mut().zip(delta) {
                if d != 0 {
                    *step = Some(step.unwrap_or(u16::MAX).min(d));
                }
            }
            let distance = f64::from(delta[0]).hypot(f64::from(delta[1]));
            m.distance += distance;
            m.histogram[(distance as u32).ilog2().min(7) as usize] += 1;
            m.max_gap_us = m.max_gap_us.max(time.saturating_sub(last));
        }
        self.points.push((time, x, y));
        self.seen.insert(xy);
        m.samples = self.points.len();
        m.unique = self.seen.len();
        let low = m.min.get_or_insert(xy);
        let high = m.max.get_or_insert(xy);
        for i in 0..2 {
            self.axes[i].insert(xy[i]);
            m.positions[i] = self.axes[i].len();
            low[i] = low[i].min(xy[i]);
            high[i] = high[i].max(xy[i]);
        }
    }
}

#[derive(Clone, Serialize)]
pub struct Report {
    trace: StickTrace,
    stages: [Metrics; 4],
}

#[derive(Default)]
pub struct Cache {
    session: u64,
    trace: Option<StickTrace>,
    stages: [Stage; 4],
    overflow: u32,
}

impl Cache {
    pub fn ingest(&mut self, mut trace: StickTrace) {
        if trace.session != self.session || self.trace.as_ref().is_some_and(|t| t.finished) {
            return;
        }
        for (stage, chunk) in self.stages.iter_mut().zip(&mut trace.points) {
            for point in std::mem::take(chunk) {
                if stage.points.len() == MAX_POINTS {
                    self.overflow = self.overflow.saturating_add(1);
                } else {
                    stage.append(point);
                }
            }
        }
        trace.dropped = trace.dropped.saturating_add(self.overflow);
        self.trace = Some(trace);
    }

    pub fn summary(&self) -> Option<Report> {
        Some(Report {
            trace: self.trace.clone()?,
            stages: std::array::from_fn(|i| self.stages[i].metrics.clone()),
        })
    }

    fn read(&self, offsets: [usize; 4], limit: usize) -> Option<Report> {
        let mut result = self.summary()?;
        for (i, stage) in self.stages.iter().enumerate() {
            let start = offsets[i].min(stage.points.len());
            let end = (start + limit).min(stage.points.len());
            result.trace.points[i].extend_from_slice(&stage.points[start..end]);
        }
        Some(result)
    }
}

#[tauri::command]
pub async fn set_stick_precision(
    state: State<'_, AppState>,
    session: u64,
    active: bool,
    revision: u64,
    right: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        let _guard = state.operations.lock().map_err(text)?;
        if active {
            *state.client.stick_trace.lock().map_err(text)? = Cache {
                session,
                ..Cache::default()
            };
            state.client.request(Command::StartStickPrecision {
                session,
                expected_revision: revision,
                right,
            })
        } else {
            state.client.request(Command::EndStickPrecision { session })
        }
    })
    .await
}

#[tauri::command]
pub fn read_stick_precision(
    state: State<'_, AppState>,
    session: u64,
    offsets: [usize; 4],
) -> Result<Option<Report>, String> {
    let cache = state.client.stick_trace.lock().map_err(text)?;
    if cache.session != session {
        return Ok(None);
    }
    Ok(cache.read(offsets, PAGE))
}

#[tauri::command]
pub async fn export_stick_precision(
    state: State<'_, AppState>,
    session: u64,
    path: PathBuf,
) -> Result<(), String> {
    let state = state.inner().clone();
    background(move || {
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            return Err("请保存为 JSON".into());
        }
        let report = state
            .client
            .stick_trace
            .lock()
            .map_err(text)?
            .read([0; 4], MAX_POINTS)
            .filter(|r| r.trace.session == session && r.trace.finished)
            .ok_or("请在测量结束后导出本次采样。")?;
        // Serialize tuples directly instead of allocating a JSON tree for
        // every coordinate of a high-rate capture.
        #[derive(Serialize)]
        struct Export {
            version: &'static str,
            columns: [&'static str; 3],
            streams: [&'static str; 4],
            stick_precision: Report,
        }
        let data = Export {
            version: env!("CARGO_PKG_VERSION"),
            columns: ["time_us", "x", "y"],
            streams: [
                "physical_y_down",
                "mapped_y_up",
                "submitted_y_up",
                "xusb_y_up",
            ],
            stick_precision: report,
        };
        motion_core::storage::atomic_write(&path, &serde_json::to_vec(&data).map_err(text)?)
            .map_err(text)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn count_new_pairs_without_confusing_return_trips_with_new_positions() {
        let mut stage = Stage::default();
        for point in [(0, 0, 0), (20, 0, 0), (100, 3, 4), (120, 0, 0)] {
            stage.append(point);
        }
        let m = stage.metrics;
        assert_eq!((m.samples, m.unique, m.positions), (3, 2, [2, 2]));
        assert_eq!(m.min_step, [Some(3), Some(4)]);
        assert_eq!(m.distance, 10.0);
        assert_eq!((m.histogram[2], m.max_gap_us), (2, 100));
    }

    #[test]
    fn signed_extremes_and_independent_axes_remain_exact() {
        let mut stage = Stage::default();
        stage.append((1, i16::MIN, 0));
        stage.append((1, i16::MAX, 0));
        stage.append((2, i16::MAX, 1));
        assert_eq!(stage.metrics.min_step, [Some(65535), Some(1)]);
        assert_eq!(stage.metrics.histogram, [1, 0, 0, 0, 0, 0, 0, 1]);
    }
}
