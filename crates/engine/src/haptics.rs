//! Native haptic PCM transport and selected-device lifecycle. Physical I/O is
//! isolated from SDL's timestamped event loop and the USB/IP pacing callback.
mod apex;
pub mod flydigi;
mod dsp;
mod minimum;
pub mod probe;
pub mod tuning;
use tuning::{Mixer, Tuning};
#[cfg(windows)]
pub(crate) mod dualsense_bt;
#[cfg(windows)]
pub mod bt_audio;
pub(crate) mod protocol;
pub mod transport;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread::JoinHandle,
    time::{Duration, Instant},
};

const MAX_BYTES: usize = 40 * 48 * 8; // 40 ms of four-channel 48 kHz s16 PCM
const MAX_AGE: Duration = Duration::from_millis(40);
const PERIOD: Duration = Duration::from_millis(8);

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct HapticStatus {
    pub route: String,
    pub input_peak: [f32; 2],
    pub output_peak: [f32; 2],
    pub limited_samples: u64,
    pub ducked_samples: u64,
    pub missed_deadlines: u64,
    pub callback_drops: u64,
    pub max_write_us: u64,
    pub max_interval_us: u64,
    pub clock_corrections: u64,
    pub buffer_target_ms: usize,
    pub mode_flags: [u8; 2],
    pub state: String,
    pub received_frames: u64,
    pub sent_packets: u64,
    pub dropped_frames: u64,
    pub underrun_samples: u64,
    pub clipped_samples: u64,
    pub queued_ms: usize,
    pub error: Option<String>,
}
struct Chunk {
    at: Instant,
    epoch: u64,
    pcm: Vec<u8>,
}
struct Inbox {
    game: crate::adaptive::Updates,
    cue: Option<(flydigi::Cue,f32,Instant)>,
    flydigi: flydigi::Config,
    axes: [f32;2],
    tuning: Tuning,
    chunks: VecDeque<Chunk>,
    bytes: usize,
    enabled: bool,
    gain: f32,
    rumble: [f32; 2],
    heartbeat: Instant,
    status: HapticStatus,
    uid: Option<Vec<u8>>,
}
#[derive(Clone)]
pub struct Bus {
    inbox: Arc<Mutex<Inbox>>,
    epoch: Arc<AtomicU64>,
    contention: Arc<AtomicU64>,
}
impl Default for Bus {
    fn default() -> Self {
        Self {
            inbox: Arc::new(Mutex::new(Inbox {
                game: Default::default(),
                cue: None,
                flydigi: Default::default(), axes: [0.;2],
                tuning: Tuning::default(),
                chunks: VecDeque::new(),
                bytes: 0,
                enabled: false,
                gain: 1.,
                rumble: [0.; 2],
                heartbeat: Instant::now(),
                status: HapticStatus {
                    state: "starting".into(),
                    ..Default::default()
                },
                uid: None,
            })),
            epoch: Arc::new(AtomicU64::new(0)),
            contention: Default::default(),
        }
    }
}
impl Bus {
    pub fn pcm_sink(&self) -> flexinput_usbip::PcmSink {
        let bus = self.clone();
        Box::new(move |pcm| bus.push(pcm, Instant::now()))
    }
    fn push(&self, pcm: &[u8], now: Instant) {
        let Ok(mut inbox) = self.inbox.try_lock() else {
            // A contended status read must not invalidate the entire playing block.
            self.contention
                .fetch_add((pcm.len() / 8) as u64, Ordering::Relaxed);
            if pcm.is_empty() {
                self.epoch.fetch_add(1, Ordering::AcqRel);
            }
            return;
        };
        if !inbox.enabled
            || now.saturating_duration_since(inbox.heartbeat) > Duration::from_millis(100)
        {
            return;
        }
        if pcm.is_empty() || pcm.len() % 8 != 0 {
            inbox.chunks.clear();
            inbox.bytes = 0;
            self.epoch.fetch_add(1, Ordering::AcqRel);
            return;
        }
        inbox.status.received_frames += (pcm.len() / 8) as u64;
        while inbox.bytes + pcm.len() > MAX_BYTES {
            let Some(old) = inbox.chunks.pop_front() else {
                break;
            };
            inbox.bytes -= old.pcm.len();
            inbox.status.dropped_frames += (old.pcm.len() / 8) as u64;
        }
        let skip = pcm.len().saturating_sub(MAX_BYTES);
        inbox.status.dropped_frames += (skip / 8) as u64;
        let pcm = pcm[skip..].to_vec();
        inbox.bytes += pcm.len();
        inbox.chunks.push_back(Chunk {
            at: now,
            epoch: self.epoch.load(Ordering::Acquire),
            pcm,
        });
    }
    pub fn update(&self, enabled: bool, gain: f32, rumble: [f32; 2]) {
        let mut i = self.inbox.lock().unwrap();
        if enabled != i.enabled {
            i.chunks.clear();
            i.bytes = 0;
            self.epoch.fetch_add(1, Ordering::AcqRel);
        }
        if !enabled {
            i.game = Default::default();
            i.cue = None;
            i.status.mode_flags = [0; 2];
        }
        i.enabled = enabled;
        i.gain = if gain.is_finite() {
            gain.clamp(0., 2.)
        } else {
            0.
        };
        i.rumble = if enabled {
            rumble.map(|v| if v.is_finite() { v.clamp(0., 1.) } else { 0. })
        } else {
            [0.; 2]
        };
        i.heartbeat = Instant::now();
    }
    pub fn play_cue(&self,cue:flydigi::Cue,gain:f32){
        self.inbox.lock().unwrap().cue=Some((cue,gain,Instant::now()));
    }
    pub fn incoming(&self, updates: crate::adaptive::Updates) {
        if updates == [None; 2] { return; }
        let mut i = self.inbox.lock().unwrap();
        for (target, raw) in i.game.iter_mut().zip(updates) {
            if raw.is_some() { *target = raw; }
        }
    }
    pub fn controls(&self, config:flydigi::Config, axes:[f32;2]) {
        let mut i=self.inbox.lock().unwrap();
        i.flydigi=config; i.axes=axes;
    }
    pub fn configure(&self, tuning: Tuning, flags: Option<[u8; 2]>) {
        let mut i = self.inbox.lock().unwrap();
        i.tuning = tuning;
        if let Some(f) = flags {
            i.status.mode_flags = f;
        }
    }
    pub fn suspend(&self) {
        self.update(false, 0., [0.; 2]);
    }
    pub fn status(&self) -> HapticStatus {
        let mut status = self.inbox.lock().unwrap().status.clone();
        status.callback_drops = self.contention.load(Ordering::Relaxed);
        status
    }
    pub fn identity(&self) -> Option<Vec<u8>> {
        self.inbox.lock().unwrap().uid.clone()
    }
}

#[cfg(test)]
type Renderer = WaveRenderer<{ dsp::RATE }, 769, { dsp::BLOCK }>;
struct WaveRenderer<const RATE: usize, const TAPS: usize, const BLOCK: usize> {
    filter: dsp::StereoResampler<RATE, TAPS>,
    samples: VecDeque<(Instant, [f32; 2])>,
    last_feed: Option<Instant>,
    sample_clock: u64,
    mix: Mixer,
    tuning: Tuning,
    missed: u64,
    last_signal: Option<Instant>,
}
impl<const RATE: usize, const TAPS: usize, const BLOCK: usize> Default
    for WaveRenderer<RATE, TAPS, BLOCK>
{
    fn default() -> Self {
        Self {
            filter: Default::default(),
            samples: VecDeque::with_capacity(RATE * 40 / 1000),
            last_feed: None,
            sample_clock: 0,
            mix: Default::default(),
            tuning: Default::default(),
            missed: 0,
            last_signal: None,
        }
    }
}
impl<const RATE: usize, const TAPS: usize, const BLOCK: usize> WaveRenderer<RATE, TAPS, BLOCK> {
    fn reset(&mut self) {
        self.filter.reset();
        self.samples.clear();
        self.last_feed = None;
        self.sample_clock = 0;
        self.mix = Mixer::default();
        self.last_signal = None;
    }
    fn feed(&mut self, chunk: Chunk, now: Instant) -> u64 {
        if now.saturating_duration_since(chunk.at) > MAX_AGE {
            return (chunk.pcm.len() / 8) as u64;
        }
        if self
            .last_feed
            .is_some_and(|t| chunk.at.saturating_duration_since(t) > MAX_AGE)
        {
            self.reset();
        }
        self.last_feed = Some(chunk.at);
        self.filter
            .feed(&chunk.pcm, |s| self.samples.push_back((chunk.at, s)));
        let excess = self.samples.len().saturating_sub(RATE * 40 / 1000);
        self.samples.drain(..excess);
        excess as u64 * (48000 / RATE) as u64
    }
    fn render(
        &mut self,
        now: Instant,
        enabled: bool,
        gain: f32,
        rumble: [f32; 2],
    ) -> ([[f32; 2]; BLOCK], u64, u64) {
        if !enabled {
            if self.last_feed.is_some() || self.sample_clock != 0 {
                self.reset();
            }
            return ([[0.; 2]; BLOCK], 0, 0);
        }
        while self
            .samples
            .front()
            .is_some_and(|(at, _)| now.saturating_duration_since(*at) > MAX_AGE)
        {
            self.samples.pop_front();
            self.missed += (48000 / RATE) as u64;
        }
        let mut output = [[0.; 2]; BLOCK];
        let mut underrun = 0;
        let mut clipped = 0;
        for pair in &mut output {
            let sample = self.samples.pop_front().map(|s| s.1).unwrap_or_else(|| {
                if self
                    .last_signal
                    .is_some_and(|t| now.saturating_duration_since(t) < MAX_AGE)
                {
                    underrun += 1;
                }
                [0.; 2]
            });
            if sample.iter().any(|v| v.abs() > 0.0005) {
                self.last_signal = Some(now);
            }
            for side in 0..2 {
                // OpenFlydigi ds5_apex6.py's ordinary rumble approximation,
                // mixed by the one motor owner while stream mode is active.
                let phase = self.sample_clock as f64 / RATE as f64
                    * [80., 160.][side]
                    * std::f64::consts::TAU;
                let value = if RATE == 1000 {
                    self.mix.mix(
                        side,
                        sample[side] * gain,
                        0.35 * rumble[side] * phase.sin() as f32,
                        &self.tuning,
                    )
                } else {
                    sample[side] * gain
                };
                clipped += u64::from(value.abs() > 1.);
                pair[side] = value.clamp(-1., 1.);
            }
            self.sample_clock += 1;
        }
        (output, underrun, clipped)
    }
}

fn stream_waveforms<const RATE: usize, const TAPS: usize, const BLOCK: usize>(
    bus: &Bus,
    cancel: &AtomicBool,
    period: Duration,
    speaker_enabled: bool,
    mut write: impl FnMut([[f32; 2]; BLOCK], Option<&[[i16; 2]; 512]>, bool, bool) -> Result<bool>,
) -> Result<()> {
    let waiter = flexinput_engine::HrWaiter::new();
    let mut renderer = WaveRenderer::<RATE, TAPS, BLOCK>::default();
    // Only the combined DualSense packet consumes the front pair. Both queues
    // use the same 512-frame USB window, heartbeat and discontinuity checks.
    let mut front = VecDeque::new();
    let mut epoch = bus.epoch.load(Ordering::Acquire);
    let mut next = Instant::now();
    let mut previous = None;
    let mut last_sent: Option<Instant> = None;
    let mut target = 0usize;
    let mut primed = false;
    let mut stable = 0;
    let mut peak = [0f32; 2];
    let mut out_peak = [0f32; 2];
    let mut last_peak = next;
    let mut previous_active = false;
    let mut previous_sent = false;

    while !cancel.load(Ordering::Acquire) {
        let now = Instant::now();
        let (chunks, active, gain, rumble, current, tuning) = {
            let mut i = bus.inbox.lock().unwrap();
            let chunks = std::mem::take(&mut i.chunks);
            i.bytes = 0;
            (
                chunks,
                i.enabled
                    && now.saturating_duration_since(i.heartbeat) < Duration::from_millis(100),
                i.gain,
                if i.flydigi.mix().is_some_and(|m|m.enhance) {[0.;2]}else{i.rumble},
                bus.epoch.load(Ordering::Acquire),
                i.tuning,
            )
        };
        let discontinuity = current != epoch
            || previous != Some(tuning)
            || previous_active != active
            || now.saturating_duration_since(next) > MAX_AGE;
        let mut dropped = 0;
        if discontinuity {
            if previous != Some(tuning) {
                renderer.filter = dsp::StereoResampler::for_mode(if RATE == 1000 {
                    tuning.apex_filter
                } else {
                    tuning.ds_filter
                });
                renderer.tuning = tuning;
                previous = Some(tuning);
            }
            dropped += renderer.samples.len() as u64 * (48000 / RATE) as u64;
            previous_active = active;
            primed = false;
            target = 0;
            stable = 0;
            previous_sent = false;
            renderer.reset();
            front.clear();
            epoch = current;
        }
        if now.duration_since(last_peak) >= Duration::from_millis(200) {
            peak = [0.; 2];
            out_peak = [0.; 2];
            last_peak = now;
        }
        for chunk in chunks {
            if chunk.epoch == current && active {
                for p in chunk.pcm.chunks_exact(8) {
                    for (j, &ix) in [4, 6].iter().enumerate() {
                        peak[j] = peak[j]
                            .max((i16::from_le_bytes([p[ix], p[ix + 1]]) as f32).abs() / 32768.);
                    }
                }
                if speaker_enabled && active && now.saturating_duration_since(chunk.at) <= MAX_AGE {
                    front.extend(chunk.pcm.chunks_exact(8).map(|p| {
                        (
                            chunk.at,
                            [
                                i16::from_le_bytes([p[0], p[1]]),
                                i16::from_le_bytes([p[2], p[3]]),
                            ],
                        )
                    }));
                    front.drain(..front.len().saturating_sub(MAX_BYTES / 8));
                }
                dropped += renderer.feed(chunk, now);
            } else {
                dropped += (chunk.pcm.len() / 8) as u64;
            }
        }
        // Let one short block accumulate at startup. Following a real gap, grow
        // the reserve by 1 ms. Never delay pure HID rumble or wait on silence.
        let queued = renderer.samples.len();
        let recent = renderer
            .last_feed
            .is_some_and(|t| now.saturating_duration_since(t) < period);
        let waited = renderer
            .samples
            .front()
            .is_some_and(|(at, _)| now.saturating_duration_since(*at) >= period);
        if queued >= BLOCK + target || !recent || waited {
            primed = queued > 0;
        }
        let hold = active && !primed && queued > 0 && recent && rumble == [0.; 2];
        let (packet, underrun, clipped) = if hold {
            ([[0.; 2]; BLOCK], 0, 0)
        } else {
            renderer.render(now, active, gain, rumble)
        };
        dropped += std::mem::take(&mut renderer.missed);
        if underrun > 0 && queued > 0 {
            target = (target + RATE / 1000).min(BLOCK / 2);
            primed = false;
            stable = 0;
        } else if queued >= BLOCK {
            stable += 1;
            if stable >= 250 {
                target = target.saturating_sub(RATE / 1000);
                stable = 0;
            }
        } else if queued == 0 {
            primed = false;
        }
        for pair in packet {
            for j in 0..2 {
                out_peak[j] = out_peak[j].max(pair[j].abs());
            }
        }
        // Recheck transitions after DSP, before emitting the packet.
        let interrupted =
            cancel.load(Ordering::Acquire) || epoch != bus.epoch.load(Ordering::Acquire);
        let packet = if interrupted {
            [[0.; 2]; BLOCK]
        } else {
            packet
        };
        let consumed = queued.saturating_sub(renderer.samples.len()).min(BLOCK);
        let speaker = speaker_enabled.then(|| {
            if interrupted || !active {
                front.clear();
            }
            if hold {
                return [[0; 2]; 512];
            }
            while front
                .front()
                .is_some_and(|(at, _)| now.saturating_duration_since(*at) > MAX_AGE)
            {
                front.pop_front();
            }
            // Keep the unconsumed fractional resampler window in both channels.
            std::array::from_fn(|i| {
                if i < consumed * (48000 / RATE) {
                    front.pop_front().map_or([0; 2], |(_, pcm)| pcm)
                } else {
                    [0; 2]
                }
            })
        });
        let start = Instant::now();
        let sent = write(
            packet,
            speaker.as_ref(),
            tuning.ds_double,
            discontinuity || interrupted || !active,
        )?;
        let write_us = start.elapsed().as_micros() as u64;
        // Correct slow clock drift with a bounded period change (at most 0.5%).
        let reserve = renderer.samples.len();
        let correction = if !active || !primed || queued < BLOCK {
            0.
        } else {
            ((target as f64 - reserve as f64) / BLOCK as f64 * 0.005).clamp(-0.005, 0.005)
        };
        next += period.mul_f64(1. + correction);
        let after = Instant::now();
        let late = next <= after;
        if late {
            // Advance by whole slots without burst writes or shifting the time base.
            let slots = after.duration_since(next).as_nanos() / period.as_nanos() + 1;
            next += period.mul_f64(slots as f64);
        }
        {
            let mut i = bus.inbox.lock().unwrap();
            i.status.state = if active { "streaming" } else { "paused" }.into();
            i.status.sent_packets += u64::from(sent);
            i.status.route = if RATE == 1000 {
                "APEX 0x57"
            } else if tuning.ds_double {
                "BT 0x39"
            } else {
                "BT 0x36"
            }
            .into();
            i.status.input_peak = peak;
            i.status.output_peak = out_peak;
            i.status.limited_samples += std::mem::take(&mut renderer.mix.limited);
            i.status.ducked_samples += std::mem::take(&mut renderer.mix.ducked);
            i.status.buffer_target_ms = target * 1000 / RATE;
            i.status.clock_corrections += u64::from(correction != 0.);
            i.status.missed_deadlines += u64::from(late && active);
            if sent {
                i.status.max_write_us = i.status.max_write_us.max(write_us);
                if previous_sent {
                    if let Some(at) = last_sent {
                        i.status.max_interval_us = i
                            .status
                            .max_interval_us
                            .max(start.duration_since(at).as_micros() as u64);
                    }
                }
                last_sent = Some(start);
            }
            previous_sent = sent
                || (tuning.ds_double
                    && speaker_enabled
                    && last_sent.is_some_and(|at| start.duration_since(at) < period.mul_f64(1.6)));
            i.status.dropped_frames += dropped;
            i.status.underrun_samples += underrun;
            i.status.clipped_samples += clipped;
            i.status.queued_ms = renderer.samples.len() * 1000 / RATE + i.bytes / (48 * 8);
        }
        waiter.wait(next.saturating_duration_since(Instant::now()));
    }
    Ok(())
}

pub struct Session {
    pub bus: Bus,
    cancel: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}
impl Session {
    pub fn start(factory: transport::Factory, expected: Option<Vec<u8>>) -> Result<Self> {
        Self::open(factory,expected,Default::default(),true,None)
    }
    pub fn open(factory:transport::Factory,expected:Option<Vec<u8>>,config:flydigi::Config,grips:bool,preview:Option<flydigi::Preview>)->Result<Self>{
        use flydigi::{Config,Preview};
        config.validate()?;
        let bus = Bus::default();
        bus.controls(config,[0.;2]);
        let cancel = Arc::new(AtomicBool::new(false));
        let worker_bus = bus.clone();
        let worker_cancel = cancel.clone();
        let worker = std::thread::Builder::new()
            .name("apex-haptics".into())
            .spawn(move || {
                let run = || -> Result<()> {
                    let io=factory()?;
                    let detect=matches!(preview,Some(Preview::Detect));
                    if config.force_pad() || (detect && (flydigi::is_v1(&*io)||flydigi::is_v2(&*io))) {
                        anyhow::ensure!(detect || matches!(config,Config::Apex4{..})==flydigi::is_v1(&*io),"APEX model mismatch");
                        return flydigi::run_force(io,&worker_bus,&worker_cancel,detect);
                    }
                    anyhow::ensure!(!flydigi::is_v1(&*io) && !flydigi::is_v2(&*io) && io.layout().output_size>=32,"APEX 6 Pro vendor interface required");
                    let test=if let Some(Preview::Test{motor})=preview{Some(motor)}else{None};
                    let triggers=config.enabled() || matches!(test,Some(flydigi::Motor::LeftTrigger|flydigi::Motor::RightTrigger));
                    let mut device=apex::Apex::open(io,worker_cancel.clone(),expected,triggers,grips,detect)?;
                    if detect {worker_bus.inbox.lock().unwrap().status.route="apex6".into();return Ok(());}
                    let mut coils=flydigi::Coils::default();
                    {
                        let mut inbox = worker_bus.inbox.lock().unwrap();
                        inbox.uid = Some(device.uid.clone());
                        inbox.chunks.clear();
                        inbox.bytes = 0;
                    }
                    let result = stream_waveforms::<{ dsp::RATE }, 769, { dsp::BLOCK }>(
                        &worker_bus,
                        &worker_cancel,
                        PERIOD,
                        false,
                        |packet, _, _, reset| {
                            let (cfg,axes,levels,cue,game)={
                                let mut i=worker_bus.inbox.lock().unwrap();
                                (i.flydigi,i.axes,i.rumble,if reset {None}else{i.cue.take()},if reset{[None;2]}else{std::mem::take(&mut i.game)})
                            };
                            let mut data=if reset {
                                coils.silence()
                            } else {
                                coils.incoming(game);
                                coils.levels(levels);
                                if let Some((cue,gain,_))=cue.filter(|(_,_,at)|at.elapsed()<Duration::from_millis(100)){
                                    coils.play(cue,gain);
                                }
                                coils.render(packet,cfg,axes,test)
                            };
                            if !grips {
                                data[4]&=!0x18;
                                data[31]=data[2..31].iter().fold(0u8,|s,b|s.wrapping_add(*b));
                            }
                            device.send(&data)?;
                            Ok(test.is_none() || !reset)
                        },
                    );
                    let stop = device.stop();
                    match (result, stop) {
                        (Err(e), Err(cleanup)) => {
                            anyhow::bail!("{e:#}; motor restoration failed: {cleanup:#}")
                        }
                        (Err(e), _) | (_, Err(e)) => Err(e),
                        _ => Ok(()),
                    }
                };
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
                worker_bus.suspend();
                let mut i = worker_bus.inbox.lock().unwrap();
                i.status.queued_ms = 0;
                match result {
                    Ok(Ok(())) => i.status.state = "stopped".into(),
                    Ok(Err(e)) => {
                        i.status.state = "error".into();
                        i.status.error = Some(format!("{e:#}"));
                    }
                    Err(_) => {
                        i.status.state = "error".into();
                        i.status.error =
                            Some("Haptic worker panicked; motor restoration is unconfirmed".into());
                    }
                }
            })
            .context("Start haptic worker")?;
        Ok(Self {
            bus,
            cancel,
            worker: Some(worker),
        })
    }
    pub fn stop(&mut self) -> Result<()> {
        self.bus.suspend();
        self.cancel.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            worker
                .join()
                .map_err(|_| anyhow::anyhow!("Haptic worker failed"))?;
        }
        if let Some(error) = self.bus.status().error {
            anyhow::bail!("{error}");
        }
        Ok(())
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mock_worker_relays_pcm_then_suspends_and_joins_without_replay() {
        let (factory, writes) = apex::tests::factory();
        let mut session = Session::start(factory, None).unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while session.bus.identity().is_none() {
            assert!(
                Instant::now() < deadline,
                "{}",
                session.bus.status().error.unwrap_or_default()
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        session.bus.update(true, 1., [0.; 2]);
        let pcm: Vec<_> = (0..1920)
            .flat_map(|_| [0i16, 0, 20000, 0].into_iter().flat_map(i16::to_le_bytes))
            .collect();
        session.bus.push(&pcm, Instant::now());
        loop {
            if writes
                .lock()
                .unwrap()
                .iter()
                .any(|p| p[2] == 0x57 && (6..29).step_by(3).any(|i| p[i] > 150))
            {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "No stereo waveform reached mock HID"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(writes
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p[2] == 0x57)
            .all(|p| (7..29).step_by(3).all(|i| p[i] == 128)));
        session.bus.suspend();
        std::thread::sleep(Duration::from_millis(24));
        assert!(writes
            .lock()
            .unwrap()
            .iter()
            .rev()
            .find(|p| p[2] == 0x57)
            .unwrap()[5..29]
            .iter()
            .all(|v| *v == 128));
        session.stop().unwrap();
        let count = writes.lock().unwrap().len();
        std::thread::sleep(Duration::from_millis(12));
        assert_eq!(writes.lock().unwrap().len(), count);
        assert_eq!(session.bus.status().state, "stopped");
    }
    #[test]
    fn callback_is_bounded_and_suspend_discards_old_audio() {
        let bus = Bus::default();
        bus.update(true, 1., [1.; 2]);
        for _ in 0..12 {
            bus.push(&vec![0; 384 * 8], Instant::now());
        }
        let i = bus.inbox.lock().unwrap();
        assert!(i.bytes <= MAX_BYTES);
        assert!(i.status.dropped_frames > 0);
        drop(i);
        bus.suspend();
        bus.push(&[0; 384], Instant::now());
        let i = bus.inbox.lock().unwrap();
        assert!(i.chunks.is_empty());
        assert_eq!(i.rumble, [0.; 2]);
    }
    #[test]
    fn expired_waveforms_and_disabled_sessions_are_silent() {
        let now = Instant::now();
        let mut r = Renderer::default();
        let expired = Chunk {
            at: now - Duration::from_millis(50),
            epoch: 0,
            pcm: vec![127; 384 * 8],
        };
        assert_eq!(r.feed(expired, now), 384);
        assert_eq!(r.render(now, true, 1., [0.; 2]).0, [[0.; 2]; 8]);
        assert_eq!(r.render(now, false, 1., [1.; 2]).0, [[0.; 2]; 8]);
        assert!(r
            .render(now, true, 1., [1., 0.])
            .0
            .iter()
            .any(|s| s[0] != 0.));
        assert!(r
            .render(now, true, 1., [1., 0.])
            .0
            .iter()
            .all(|s| s[1] == 0.));
    }
}
