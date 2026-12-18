//! APEX 6 Pro USB/receiver input on the existing FlexInput capture thread. See docs/flexinput-reuse.md.
use super::{windows_input_origin, Device, InputOrigin, PowerInfo, Sdl, BUTTONS};
use crate::haptics::{
    protocol::{frame, reply},
    transport::Transport,
};
use anyhow::{ensure, Context, Result};
use flexinput_devices::raw::{RawEvent, SampleTime};
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FlydigiInput {
    #[default]
    Auto,
    Native,
    Sdl,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct ApexInput {
    pub sdl_available: bool,
    pub sdl_motion: bool,
    pub native: Option<Identity>,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Identity {
    pub model: u8,
    pub wireless: bool,
    pub firmware: u16,
    pub compatible: bool,
}
impl Identity {
    fn parse(data: &[u8]) -> Result<Self> {
        ensure!(
            data.len() == 25 && matches!(data[1], 0 | 1),
            "需要 USB 或 2.4 GHz 接收器连接"
        );
        let model = data[0];
        let compatible = !matches!(model, 150 | 152);
        ensure!(
            !matches!(model, 0 | 149 | 255)
                && data[24] & 0x80 != 0
                && (!compatible || data[24] & 0x11 == 0x11),
            "飞智型号 {model} 的硬件能力与八爪鱼 6 Pro 不匹配，请使用 SDL 兼容输入"
        );
        Ok(Self {
            model,
            wireless: data[1] == 1,
            firmware: u16::from_be_bytes([data[10], data[11]]),
            compatible,
        })
    }
}
impl ApexInput {
    pub fn use_native(self, mode: FlydigiInput) -> bool {
        match mode {
            FlydigiInput::Native => true,
            FlydigiInput::Sdl => false,
            FlydigiInput::Auto => !self.sdl_motion,
        }
    }
}

// Preserve the SDL gamepad binding indices, including M1..4 and LM/RM.
const KEYS: [(u8, u8); 23] = [
    (0, 4),
    (1, 5),
    (2, 7),
    (3, 8),
    (4, 6),
    (5, 27),
    (6, 9),
    (7, 14),
    (8, 15),
    (9, 10),
    (10, 11),
    (11, 0),
    (12, 2),
    (13, 3),
    (14, 1),
    (16, 18),
    (17, 19),
    (18, 20),
    (19, 21),
    (21, 22),
    (22, 23),
    // EF byte 14 (key field starts at 11), verified on model 150, FW 9086.
    (23, 25), // bottom left -> misc4
    (24, 24), // bottom right -> misc5
];
fn key_map(bottom_buttons: bool) -> &'static [(u8, u8)] {
    if bottom_buttons {
        &KEYS
    } else {
        &KEYS[..KEYS.len() - 2]
    }
}
const VID: u16 = 0x37d7;
const PID: u16 = 0x2502;

// Enumerate metadata only. Never open an unselected device or substitute another
// path by VID/PID. Both discovery sources may describe the same HID collection.
pub(super) fn discover(devices: &mut Vec<Device>) {
    use flexinput_devices::sdl_sys::hidapi::*;
    if !crate::haptics::transport::physical_enabled() {
        return;
    }
    // SAFETY: the verified DLL is resident. Strings are copied before freeing the list.
    unsafe {
        let head = SDL_hid_enumerate(VID, PID);
        let mut next = head;
        while let Some(info) = next.as_ref() {
            next = info.next;
            if info.vendor_id != VID
                || info.product_id != PID
                || info.usage_page != 0xffa0
                || info.bus_type == SDL_HID_API_BUS_BLUETOOTH
                || info.path.is_null()
            {
                continue;
            }
            let path = super::string(info.path);
            if !path.starts_with(r"\\?\")
                || path.len() >= 2048
                || windows_input_origin(&path) != InputOrigin::Physical
                || Sdl::is_bluetooth(&path)
            {
                continue;
            }
            merge(devices, path);
        }
        if !head.is_null() {
            SDL_hid_free_enumeration(head);
        }
    }
}
fn merge(devices: &mut Vec<Device>, path: String) {
    if let Some(d) = devices
        .iter_mut()
        .find(|d| d.path.eq_ignore_ascii_case(&path))
    {
        if d.origin == InputOrigin::Virtual
            || (d.vendor, d.product) != (VID, PID)
            || d.apex_input.is_some()
        {
            return;
        }
        let sdl_available = d.gamepad && d.open_error.is_none();
        d.apex_input = Some(ApexInput {
            sdl_available,
            sdl_motion: sdl_available && d.gyro && d.accelerometer,
            native: None,
        });
        if !sdl_available {
            d.gamepad = true;
            d.open_error = None;
        }
        return;
    }
    let mut id = 0x4000_0000
        | (path
            .to_ascii_lowercase()
            .bytes()
            .fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(b as u32))
            & 0x3fff_ffff);
    while devices.iter().any(|d| d.id == id) {
        id += 1;
    }
    devices.push(Device {
        id,
        name: "Flydigi APEX 6 · HID".into(),
        path,
        vendor: VID,
        product: PID,
        origin: InputOrigin::Physical,
        gameinput_container: None,
        apex_input: Some(ApexInput {
            sdl_available: false,
            sdl_motion: false,
            native: None,
        }),
        gamepad: true,
        gyro: false,
        accelerometer: false,
        buttons: vec![],
        touchpads: 0,
        rumble: false,
        lightbar: false,
        open_error: None,
    });
}

#[derive(Default, Clone, Copy)]
struct State {
    keys: u32,
    axes: [i16; 6],
}
impl State {
    fn emit(
        &self,
        bottom_buttons: bool,
        prev: Option<Self>,
        time: SampleTime,
        mut push: impl FnMut(RawEvent),
    ) {
        for &(index, bit) in key_map(bottom_buttons) {
            let mask = 1 << bit;
            if prev.is_none_or(|old| (old.keys ^ self.keys) & mask != 0) {
                push(RawEvent::Button {
                    time,
                    index,
                    down: self.keys & mask != 0,
                });
            }
        }
        for (i, &value) in self.axes.iter().enumerate() {
            if prev.is_none_or(|old| old.axes[i] != value) {
                push(RawEvent::Axis {
                    time,
                    index: i as u8,
                    value,
                });
            }
        }
    }
}
fn packet(raw: &[u8]) -> Option<&[u8]> {
    let data = raw.strip_prefix(&[0]).unwrap_or(raw);
    if data.len() < 32 || data[..2] != [0x5a, 0xa5] || data[32..].iter().any(|&x| x != 0) {
        return None;
    }
    let sum = data[2..31].iter().fold(0u8, |s, b| s.wrapping_add(*b));
    (sum == data[31]).then_some(&data[..32])
}

#[derive(Default)]
struct Stream {
    bottom_buttons: bool,
    state: State,
    host: u64,
    sensor: u64,
}
impl Stream {
    fn sample(
        &mut self,
        data: &[u8],
        host: u64,
        step: u64,
        sensors: bool,
        events: &mut VecDeque<RawEvent>,
    ) {
        let word = |i: usize| i16::from_le_bytes([data[i], data[i + 1]]);
        let trigger = |v: u8| (i32::from(v) * 32767 / 255) as i16;
        let state = State {
            keys: u32::from_le_bytes(data[11..15].try_into().unwrap()),
            axes: [
                word(3),
                word(5).saturating_neg(),
                word(7),
                word(9).saturating_neg(),
                trigger(data[15]),
                trigger(data[16]),
            ],
        };
        self.host = host.max(self.host + 1);
        state.emit(
            self.bottom_buttons,
            Some(self.state),
            SampleTime {
                host_ns: self.host,
                sensor_ns: 0,
            },
            |e| events.push_back(e),
        );
        self.state = state;
        // EF carries no hardware timestamp. Match the pinned SDL nominal sensor
        // clock while retaining distinct per-read host timestamps, even in bursts.
        self.sensor += step;
        if sensors {
            let time = SampleTime {
                host_ns: self.host,
                sensor_ns: self.sensor,
            };
            let xyz = |i: usize, k: f32| {
                [
                    word(i) as f32 * k,
                    word(i + 4) as f32 * k,
                    -(word(i + 2) as f32) * k,
                ]
            };
            events.push_back(RawEvent::Gyro {
                time,
                value: xyz(17, 2000f32.to_radians() / 32768.),
            });
            events.push_back(RawEvent::Accel {
                time,
                value: xyz(23, 9.80665 / 4096.),
            });
        }
    }
}
pub(super) struct Session {
    io: Box<dyn Transport>,
    identity: Identity,
    pub(super) uid: Vec<u8>,
    power: PowerInfo,
    pub sensors: bool,
    pub connected: bool,
    stream: Stream,
    next_check: Instant,
    last_input: Instant,
    last_uid: Instant,
    acquired: bool,
    renew: Instant,
}
fn power(data: &[u8]) -> PowerInfo {
    let b = data[6];
    let charging = b >> 4 == 1;
    let charged = b >> 4 == 2;
    PowerInfo {
        connection: Some(if data[1] == 1 { "wireless" } else { "wired" }.into()),
        charging,
        charged,
        percent: if charged {
            Some(100)
        } else if b >> 4 <= 1 && b & 15 <= 10 {
            Some((b & 15) * 10)
        } else {
            None
        },
    }
}
fn query(io: &mut dyn Transport, command: u8, size: usize) -> Result<Vec<u8>> {
    io.write(&frame(command, &[]))?;
    let until = Instant::now() + Duration::from_millis(400);
    while Instant::now() < until {
        let raw = io.read(5)?;
        if let Some(data) = packet(&raw) {
            if let Some(payload) = reply(data, command, size, false)? {
                return Ok(payload);
            }
        }
    }
    anyhow::bail!("飞智 HID 查询超时 ({command:#x})，请检查连接并退出占用手柄的工具")
}
fn acquire(io: &mut dyn Transport) -> Result<()> {
    let mut p = [0; 21];
    p[..3].copy_from_slice(&[1, b'M', b'S']);
    io.write(&frame(0x1c, &p))
}
impl Session {
    pub fn open(mut io: Box<dyn Transport>, sensors: bool) -> Result<Self> {
        let l = io.layout();
        ensure!(
            l.output_id == 0 && l.input_ids == [0] && l.output_size >= 32,
            "不支持此飞智 HID 接口"
        );
        let info = query(&mut *io, 1, 25)?;
        let identity = Identity::parse(&info)?;
        let uid = query(&mut *io, 4, 16)?;
        ensure!(uid.iter().any(|&x| x != 0), "飞智设备身份不可用");
        let now = Instant::now();
        let mut s = Self {
            io,
            identity,
            uid,
            power: power(&info),
            sensors,
            connected: true,
            stream: Stream {
                bottom_buttons: !identity.compatible,
                ..Stream::default()
            },
            next_check: now + Duration::from_secs(1),
            last_input: now,
            last_uid: now,
            acquired: false,
            renew: now + Duration::from_secs(20),
        };
        // Prefer an already active EF stream. Only request a temporary lease
        // if the controller reports third-party access is enabled.
        let mut discard = VecDeque::new();
        let mut queried = false;
        let mut valid_reports = 0;
        while valid_reports < 3 && now.elapsed() < Duration::from_millis(500) {
            let raw = s.io.read(5)?;
            if let Some(data) = packet(&raw) {
                if data[2] == 0x10 && queried && !s.acquired {
                    ensure!(
                        data[3..5] == [1, 0] && data[9] == 1,
                        "请在飞智空间站允许第三方应用接管映射"
                    );
                    acquire(&mut *s.io)?;
                    s.acquired = true;
                }
                s.handle(data, &mut discard)?;
                if data[2] == 0xef {
                    valid_reports += 1;
                }
                discard.clear();
            }
            if !queried && valid_reports == 0 && now.elapsed() >= Duration::from_millis(50)
            {
                s.io.write(&frame(0x10, &[]))?;
                queried = true;
            }
        }
        ensure!(
            valid_reports >= 3,
            "未收到有效的飞智 EF 输入，请检查第三方接管权限或切换 SDL 兼容输入"
        );
        Ok(s)
    }
    pub fn describe(&self, d: &mut Device) {
        d.apex_input.as_mut().unwrap().native = Some(self.identity);
        d.gyro = true;
        d.accelerometer = true;
        d.touchpads = 0;
        d.buttons = key_map(self.stream.bottom_buttons)
            .iter()
            .map(|&(index, _)| BUTTONS[index as usize].to_owned())
            .collect();
    }
    pub fn power(&self) -> PowerInfo {
        self.power.clone()
    }
    pub fn snapshot(&self) -> Vec<RawEvent> {
        let mut result = Vec::with_capacity(KEYS.len() + 6);
        self.stream.state.emit(
            self.stream.bottom_buttons,
            None,
            SampleTime {
                host_ns: Sdl::now_ns(),
                sensor_ns: 0,
            },
            |e| result.push(e),
        );
        result
    }
    fn handle(&mut self, data: &[u8], events: &mut VecDeque<RawEvent>) -> Result<()> {
        match data[2] {
            0xef => {
                self.last_input = Instant::now();
                let hz = if self.identity.wireless { 295 } else { 970 };
                self.stream.sample(
                    data,
                    Sdl::now_ns(),
                    1_000_000_000 / hz,
                    self.sensors,
                    events,
                );
            }
            1 => {
                let info = reply(data, 1, 25, false)?.context("Invalid APEX info")?;
                ensure!(
                    Identity::parse(&info)? == self.identity,
                    "飞智设备型号或连接方式已变化"
                );
                self.power = power(&info);
            }
            4 => {
                ensure!(
                    reply(data, 4, 16, false)?.as_ref() == Some(&self.uid),
                    "飞智接收器已切换手柄，请重新选择"
                );
                self.last_uid = Instant::now();
            }
            _ => {}
        }
        Ok(())
    }
    pub fn poll(&mut self, events: &mut VecDeque<RawEvent>) -> Result<()> {
        ensure!(
            events.is_empty(),
            "Previous native input batch was not drained"
        );
        let now = Instant::now();
        if now >= self.next_check {
            if self
                .io
                .write(&frame(4, &[]))
                .and_then(|_| self.io.write(&frame(1, &[])))
                .is_err()
            {
                self.connected = false;
                return Ok(());
            }
            self.next_check = now + Duration::from_secs(1);
        }
        if self.acquired && now >= self.renew {
            if acquire(&mut *self.io).is_err() {
                self.connected = false;
                return Ok(());
            }
            self.renew = now + Duration::from_secs(20);
        }
        for _ in 0..512 {
            let raw = match self.io.read(0) {
                Ok(r) => r,
                Err(_) => {
                    self.connected = false;
                    break;
                }
            };
            if raw.is_empty() {
                break;
            }
            if let Some(data) = packet(&raw) {
                self.handle(data, events)?;
            }
            ensure!(events.len() <= 4096, "飞智输入事件积压，已停止输出");
        }
        if self.last_input.elapsed() > Duration::from_millis(250)
            || self.last_uid.elapsed() > Duration::from_secs(3)
        {
            self.connected = false;
        }
        if !self.connected {
            events.clear();
            events.push_back(RawEvent::Disconnected {
                time: SampleTime {
                    host_ns: Sdl::now_ns(),
                    sensor_ns: 0,
                },
            });
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn receiver_and_sdl_merge_by_path_only() {
        let mut devices = Vec::new();
        merge(&mut devices, "A".into());
        let hid = devices[0].apex_input.take().unwrap();
        assert!(hid.use_native(FlydigiInput::Auto));
        devices[0].gyro = true;
        devices[0].accelerometer = true;
        merge(&mut devices, "a".into());
        merge(&mut devices, "B".into());
        assert_eq!(devices.len(), 2);
        let both = devices[0].apex_input.unwrap();
        assert!(!both.use_native(FlydigiInput::Auto));
        assert!(both.use_native(FlydigiInput::Native));
        assert!(!hid.use_native(FlydigiInput::Sdl));
    }
    #[test]
    fn unknown_models_require_pro_features_and_usb_or_receiver() {
        let mut info = [0u8; 25];
        info[0] = 150;
        info[24] = 0x80;
        assert!(!Identity::parse(&info).unwrap().compatible);
        info[0] = 152;
        info[1] = 1;
        assert!(Identity::parse(&info).unwrap().wireless);
        info[0] = 201;
        assert!(Identity::parse(&info).is_err());
        info[24] = 0x91;
        assert!(Identity::parse(&info).unwrap().compatible);
        info[1] = 2;
        assert!(Identity::parse(&info).is_err());
        info[1] = 0;
        info[0] = 149;
        assert!(Identity::parse(&info).is_err());
    }
    #[test]
    fn unknown_bits_do_not_generate_button_events() {
        let mut stream = Stream::default();
        let mut queue = VecDeque::new();
        let mut data = [0u8; 32];
        for (i, value) in [0x80, 0, 0, 0x80].into_iter().enumerate() {
            data[14] = value;
            data[30] = value;
            stream.sample(&data, 100 + i as u64, 1000, false, &mut queue);
        }
        assert!(queue.is_empty());
    }
    #[test]
    fn ef_bottom_keys_keep_distinct_edges_and_ignore_held_frames() {
        let mut stream = Stream {
            bottom_buttons: true,
            ..Stream::default()
        };
        let mut events = VecDeque::new();
        let mut data = [0u8; 32];
        // Two left taps, six right taps. Each held report is repeated.
        for (mask, taps, name) in [(2, 2, "misc4"), (1, 6, "misc5")] {
            for _ in 0..taps {
                for value in [0, mask, mask, mask, 0, 0] {
                    data[14] = value;
                    stream.sample(&data, 100, 1000, false, &mut events);
                }
                for pressed in [true, false] {
                    let Some(RawEvent::Button { index, down, .. }) = events.pop_front() else {
                        panic!("missing edge")
                    };
                    assert_eq!((BUTTONS[index as usize], down), (name, pressed));
                }
                assert!(events.is_empty());
            }
        }
        data[14] = 0x0b;
        stream.sample(&data, 200, 1000, false, &mut events);
        let mut held = Vec::new();
        stream
            .state
            .emit(true, None, SampleTime::default(), |event| {
                if let RawEvent::Button {
                    index, down: true, ..
                } = event
                {
                    held.push(BUTTONS[index as usize]);
                }
            });
        assert_eq!(held, ["guide", "misc4", "misc5"]);
        let mut unknown = Stream::default();
        events.clear();
        data[14] = 3;
        unknown.sample(&data, 200, 1000, false, &mut events);
        assert!(events.is_empty());
    }
    #[test]
    fn ef_preserves_edges_and_motion_in_one_poll() {
        let mut stream = Stream::default();
        let mut out = VecDeque::new();
        let mut body = [0u8; 32];
        body[..3].copy_from_slice(&[0x5a, 0xa5, 0xef]);
        body[5..7].copy_from_slice(&i16::MIN.to_le_bytes());
        body[16] = 255;
        body[18] = 64;
        body[26] = 16;
        for pressed in [true, false, true] {
            body[13] = if pressed { 0xfc } else { 0 };
            body[31] = body[2..31].iter().fold(0u8, |s, b| s.wrapping_add(*b));
            stream.sample(packet(&body).unwrap(), 100, 1000, true, &mut out);
        }
        for key in [16, 17, 18, 19, 21, 22] {
            assert_eq!(
                out.iter()
                    .filter_map(|e| match e {
                        RawEvent::Button { index, down, .. } if *index == key => Some(*down),
                        _ => None,
                    })
                    .collect::<Vec<_>>(),
                [true, false, true]
            );
        }
        assert_eq!(stream.state.axes, [0, 32767, 0, 0, 0, 32767]);
        let clocks: Vec<_> = out
            .iter()
            .filter_map(|e| match e {
                RawEvent::Gyro { time, value } => {
                    assert!((value[0] - 1000f32.to_radians()).abs() < 0.001);
                    Some((time.host_ns, time.sensor_ns))
                }
                _ => None,
            })
            .collect();
        assert_eq!(clocks, [(100, 1000), (101, 2000), (102, 3000)]);
        assert_eq!(
            out.iter()
                .filter(|e| matches!(e,RawEvent::Accel{value,..} if (value[2]+9.80665).abs()<0.001))
                .count(),
            3
        );
        assert!(packet(&[&[0u8][..], &body].concat()).is_some());
        body[13] ^= 1;
        assert!(packet(&body).is_none());
        assert!(packet(&body[..30]).is_none());
    }
}
