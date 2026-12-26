//! Thin Studio DTO/lifecycle adapter over the pinned FlexInput SDL provider.
//! The selected DLL is preloaded by absolute path before delayed Rust SDL calls.
mod apex_input;
pub mod steam;
pub use apex_input::{ApexInput, FlydigiInput};
use crate::engine::InputEvent;
use crate::profile::BUTTONS;
use crate::timing::SampleTime;
use anyhow::{bail, Context, Result};
pub use flexinput_devices::gilrs_backend::NativeXInput;
pub use flexinput_devices::{own_thread::spawn_worker, ControllerKind};
use flexinput_devices::{
    raw::{RawDevice, RawEvent},
    sdl_backend::SdlBackend,
    sdl_sys::events::{
        SDL_HasEvent, SDL_SetEventEnabled, SDL_EVENT_GAMEPAD_UPDATE_COMPLETE,
        SDL_EVENT_JOYSTICK_UPDATE_COMPLETE,
    },
};
use libloading::Library;
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_void, CStr};
use std::marker::PhantomData;
use std::path::{Path, PathBuf};
use std::rc::Rc;

#[repr(C)]
struct VirtualSensor {
    kind: i32,
    rate: f32,
}
#[repr(C)]
struct VirtualDesc {
    version: u32,
    kind: u16,
    padding: u16,
    vendor: u16,
    product: u16,
    axes: u16,
    buttons: u16,
    balls: u16,
    hats: u16,
    touchpads_count: u16,
    sensors_count: u16,
    padding2: [u16; 2],
    button_mask: u32,
    axis_mask: u32,
    name: *const c_char,
    touchpads: *const c_void,
    sensors: *const VirtualSensor,
    userdata: *mut c_void,
    callbacks: [*const c_void; 8],
}
struct VirtualGuard {
    id: u32,
    joystick: Pad,
    close: unsafe extern "C" fn(Pad),
    detach: unsafe extern "C" fn(u32) -> bool,
}
impl Drop for VirtualGuard {
    fn drop(&mut self) {
        if !self.joystick.is_null() {
            unsafe {
                (self.close)(self.joystick);
            }
        }
        unsafe {
            (self.detach)(self.id);
        }
    }
}

type Pad = *mut c_void;
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputOrigin {
    Physical,
    Virtual,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Device {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub apex_input: Option<ApexInput>,
    pub id: u32,
    pub name: String,
    pub vendor: u16,
    pub product: u16,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gameinput_container: Option<String>,
    #[serde(default)]
    pub origin: InputOrigin,
    pub gyro: bool,
    pub gamepad: bool,
    pub accelerometer: bool,
    #[serde(default)]
    pub touchpads: u16,
    #[serde(default)]
    pub rumble: bool,
    #[serde(default)]
    pub lightbar: bool,
    pub buttons: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_error: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct PowerInfo {
    pub connection: Option<String>,
    pub percent: Option<u8>,
    pub charging: bool,
    pub charged: bool,
}

pub struct Sdl {
    steam: Option<steam::Input>,
    native: Option<apex_input::Session>,
    // Drop SDL handles before releasing the wrapper's DLL reference.
    backend: SdlBackend,
    raw_batch: std::collections::VecDeque<RawEvent>,
    _library: &'static Library,
    pub path: PathBuf,
    selected: Option<u32>,
    _main_thread: PhantomData<Rc<()>>,
}

// Delayed import thunks cache function addresses. Keep the selected module
// pinned until process exit, including across stop/reconnect and SDL_Quit.
static LOADED_DLL: std::sync::Mutex<Option<(PathBuf, &'static Library)>> =
    std::sync::Mutex::new(None);
fn load_dll(path: &Path) -> Result<(PathBuf, &'static Library)> {
    let path = path
        .canonicalize()
        .with_context(|| format!("SDL DLL not found: {}", path.display()))?;
    let mut loaded = LOADED_DLL
        .lock()
        .map_err(|_| anyhow::anyhow!("SDL loader lock poisoned"))?;
    if let Some((current, library)) = loaded.as_ref() {
        anyhow::ensure!(
            current == &path,
            "The process already uses a different SDL library"
        );
        return Ok((current.clone(), *library));
    }
    let library = unsafe { Library::new(&path) }.context("Load Studio SDL3.dll")?;
    let library: &'static Library = Box::leak(Box::new(library));
    *loaded = Some((path.clone(), library));
    Ok((path, library))
}

fn string(ptr: *const c_char) -> String {
    if ptr.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(ptr) }
            .to_string_lossy()
            .into_owned()
    }
}

// SDL exposes GameInput's APP_LOCAL_DEVICE_ID in place of a PnP interface path.
pub fn is_gameinput_path(path: &str) -> bool {
    path.len() == 64 && path.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Use the device tree for auto-selection. The virtual DS4 shares a VID/PID
/// with a real controller and SDL can expose both as gyro-capable.
#[cfg(windows)]
fn windows_input_origin(path: &str) -> InputOrigin {
    use windows_sys::Win32::Devices::{
        DeviceAndDriverInstallation::{
            CM_Get_Device_IDW, CM_Get_Device_Interface_PropertyW, CM_Get_Parent,
            CM_Locate_DevNodeW, CR_SUCCESS, MAX_DEVICE_ID_LEN,
        },
        Properties::{DEVPKEY_Device_InstanceId, DEVPROP_TYPE_STRING},
    };
    if !path.starts_with(r"\\?\") {
        return InputOrigin::Unknown;
    }
    let path: Vec<_> = path.encode_utf16().chain([0]).collect();
    let mut id = [0u16; MAX_DEVICE_ID_LEN as usize];
    let mut size = std::mem::size_of_val(&id) as u32;
    let mut kind = 0;
    let mut node = 0;
    // Read-only lookup from the interface link to its PnP node.
    unsafe {
        if CM_Get_Device_Interface_PropertyW(
            path.as_ptr(),
            &DEVPKEY_Device_InstanceId,
            &mut kind,
            id.as_mut_ptr().cast(),
            &mut size,
            0,
        ) != CR_SUCCESS
            || kind != DEVPROP_TYPE_STRING
            || CM_Locate_DevNodeW(&mut node, id.as_ptr(), 0) != CR_SUCCESS
        {
            return InputOrigin::Unknown;
        }
        let mut usb = false;
        let mut hardware_bus = false;
        for _ in 0..16 {
            if CM_Get_Device_IDW(node, id.as_mut_ptr(), id.len() as u32, 0) != CR_SUCCESS {
                break;
            }
            let end = id.iter().position(|&c| c == 0).unwrap_or(id.len());
            let name = String::from_utf16_lossy(&id[..end]).to_ascii_uppercase();
            if virtual_device_ancestor(&name) {
                return InputOrigin::Virtual;
            }
            usb |= name.starts_with(r"USB\ROOT_HUB");
            hardware_bus |= name.starts_with(r"PCI\") || name.starts_with(r"ACPI\");
            let mut parent = 0;
            if CM_Get_Parent(&mut parent, node, 0) != CR_SUCCESS {
                break;
            }
            node = parent;
        }
        if usb && hardware_bus {
            InputOrigin::Physical
        } else {
            InputOrigin::Unknown
        }
    }
}

fn virtual_device_ancestor(name: &str) -> bool {
    if name.starts_with("USB\\") && name.rsplit('\\').next().is_some_and(flexinput_core::own_virtual::is_own_usb_serial) { return true; }
    [
        r"ROOT\VIGEMBUS\",
        r"ROOT\HIDMAESTRO\",
        r"ROOT\HIDCLASS\",
        r"SWD\HIDMAESTRO\",
        r"SWD\HIDMAESTRO_KBM\",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}

#[cfg(not(windows))]
fn windows_input_origin(_: &str) -> InputOrigin {
    InputOrigin::Unknown
}

// Translate the two provider messages exposed by the event-session adapter.
fn event_error(message: String) -> anyhow::Error {
    match message.as_str() {
        "A FlexInput SDL event session is already active" => {
            anyhow::anyhow!("手柄输入会话已在运行")
        }
        "FlexInput raw input queue overflow; stop and release output" => {
            anyhow::anyhow!("手柄输入事件积压，无法继续处理")
        }
        _ => anyhow::Error::msg(message),
    }
}

// The XInput companion may have no readable PnP parent on GameInput.
fn hidmaestro_output(name: &str) -> bool {
    name.to_ascii_lowercase().contains("hidmaestro")
}

impl Sdl {
    pub fn haptic_factory(&self, device: &Device) -> Result<crate::haptics::transport::Factory> {
        crate::haptics::transport::factory(self._library, &device.path, device.vendor, device.product)
    }
    pub fn load(path: &Path) -> Result<Self> {
        let (path, library) = load_dll(path)?;
        let backend = SdlBackend::for_events().map_err(event_error)?;
        // This process owns the raw session. FlexInput captures actual changes
        // in its FIFO and only flushes the joystick range of SDL's public queue.
        // Gamepad completion markers otherwise survive every subsequent scan.
        unsafe {
            SDL_SetEventEnabled(SDL_EVENT_GAMEPAD_UPDATE_COMPLETE.0, false);
            SDL_SetEventEnabled(SDL_EVENT_JOYSTICK_UPDATE_COMPLETE.0, false);
        }
        let mut this = Self {
            steam: None,
            native: None,
            backend,
            raw_batch: std::collections::VecDeque::with_capacity(32),
            _library: library,
            path,
            selected: None,
            _main_thread: PhantomData,
        };
        // Preserve the Flydigi asynchronous takeover discovery window.
        let start = std::time::Instant::now();
        while start.elapsed() < std::time::Duration::from_millis(500) {
            this.backend.update_events().map_err(anyhow::Error::msg)?;
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        Ok(this)
    }
    fn device(raw: RawDevice) -> Device {
        Device {
            apex_input: None,
            id: raw.id,
            name: raw.name,
            vendor: raw.vendor,
            product: raw.product,
            origin: if raw.virtual_device {
                InputOrigin::Virtual
            } else {
                windows_input_origin(&raw.path)
            },
            gameinput_container: raw.container_id.filter(|_| is_gameinput_path(&raw.path)),
            path: raw.path,
            gyro: raw.gyro,
            gamepad: raw.gamepad,
            accelerometer: raw.accelerometer,
            touchpads: raw.touchpads,
            rumble: raw.rumble,
            lightbar: raw.lightbar,
            buttons: raw
                .buttons
                .into_iter()
                .filter_map(|i| BUTTONS.get(i as usize).map(|s| s.to_string()))
                .collect(),
            open_error: raw.open_error,
        }
    }
    pub fn has_selection(&self) -> bool {
        self.selected.is_some()
    }
    pub fn native_uid(&self) -> Option<Vec<u8>> {
        self.native.as_ref().map(|session| session.uid.clone())
    }
    pub fn devices(&mut self) -> Result<Vec<Device>> {
        // SDL_GetJoysticks lists published devices. Process pending arrivals
        // before reading that list, even if a scan raced the idle timer.
        // Once selected, only the capture clock may advance the input FIFO.
        if !self.has_selection() {
            self.poll_events()?;
        }
        let mut devices: Vec<_> = self
            .backend
            .event_devices()
            .map_err(anyhow::Error::msg)?
            .into_iter()
            .filter(|raw| !hidmaestro_output(&raw.name))
            .map(Self::device)
            .collect();
        apex_input::discover(&mut devices);
        Ok(devices)
    }
    pub fn select(&mut self, id: u32, require_gyro: bool, sensors: bool) -> Result<Device> {
        self.select_input(id, None, require_gyro, sensors, FlydigiInput::Sdl, false)
    }
    pub fn select_input(&mut self, id:u32, path:Option<&str>, require_gyro:bool, sensors:bool, mode:FlydigiInput, steam_plugin:bool) -> Result<Device> {
        let mut device = self
            .devices()?
            .into_iter()
            .find(|d| d.id == id && path.is_none_or(|p| d.path.eq_ignore_ascii_case(p)))
            .context("Selected input is unavailable")?;
        if steam_plugin && steam::supported(&device) {
            if let Some(session) = steam::Input::open(&mut device, sensors) {
                self.steam = Some(session);
                self.selected = Some(id);
                return Ok(device);
            }
            // Unavailable or inaccessible HID collection: keep the selected
            // SDL interface usable, without advertising native capabilities.
        }
        if let Some(candidate) = device.apex_input {
            if candidate.use_native(mode) {
                let result = self.haptic_factory(&device).and_then(|open| open())
                    .and_then(|io| apex_input::Session::open(io, sensors));
                match result {
                    Ok(session) => {
                        // Keep normal grip rumble on an available SDL pad. Never
                        // forward its event FIFO to the mapper in this session.
                        if !candidate.sdl_available || self.backend.select_events(id, false, false).is_err() {
                            device.rumble = false;
                            device.lightbar = false;
                        }
                        session.describe(&mut device);
                        self.native = Some(session);
                        self.selected = Some(id);
                        return Ok(device);
                    }
                    Err(_) if mode == FlydigiInput::Auto && candidate.sdl_available && !require_gyro => {}
                    Err(e) => return Err(e),
                }
            }
            anyhow::ensure!(candidate.sdl_available,"SDL 未识别此接口，请改用飞智原生输入");
        } else if mode == FlydigiInput::Native {
            bail!("未找到八爪鱼 6 Pro 原生 HID 接口");
        }
        self.backend
            .select_events(id, sensors, require_gyro)
            .map_err(anyhow::Error::msg)?;
        self.selected = Some(id);
        Ok(device)
    }
    pub fn steam_feedback(&mut self, active:bool) {
        if let Some(steam)=&mut self.steam {steam.set_active(active);}
    }
    pub fn configure_steam(&mut self, settings:Option<crate::touchpad::steam::Settings>, emit:bool) {
        if let Some(steam) = &mut self.steam { steam.configure(settings,emit); }
    }
    pub fn set_sensors(&mut self, enabled: bool, require_gyro: bool) -> Result<()> {
        if let Some(steam) = &mut self.steam {steam.sensors = enabled;return Ok(());}
        if let Some(native) = &mut self.native { native.sensors = enabled; return Ok(()); }
        self.backend
            .set_event_sensors(enabled, require_gyro)
            .map_err(anyhow::Error::msg)
    }
    // Called on the SDL owner only. Never probe another interface or open a second pad.
    pub fn power_info(&self, bluetooth: bool) -> Option<PowerInfo> {
        if self.steam.is_some() {return None;}
        if let Some(native) = &self.native { return Some(native.power()); }
        use flexinput_devices::sdl_sys::{gamepad, joystick, power};
        let id = self.selected?;
        let pad = unsafe { gamepad::SDL_GetGamepadFromID(joystick::SDL_JoystickID(id)) };
        if pad.is_null() { return None; }
        let mut percent = -1;
        let state = unsafe { gamepad::SDL_GetGamepadPowerInfo(pad, &mut percent) };
        let link = unsafe { gamepad::SDL_GetGamepadConnectionState(pad) };
        let connection = if bluetooth { Some("bluetooth") }
            else if link == joystick::SDL_JOYSTICK_CONNECTION_WIRELESS { Some("wireless") }
            else if link == joystick::SDL_JOYSTICK_CONNECTION_WIRED { Some("wired") }
            else { None };
        let charging = state == power::SDL_POWERSTATE_CHARGING;
        let charged = state == power::SDL_POWERSTATE_CHARGED;
        let battery = charging || charged || state == power::SDL_POWERSTATE_ON_BATTERY;
        Some(PowerInfo {
            connection: connection.map(String::from),
            percent: (battery && (0..=100).contains(&percent)).then_some(percent as u8),
            charging, charged,
        })
    }
    pub fn is_bluetooth(path: &str) -> bool {
        #[cfg(windows)]
        {
            use flexinput_devices::devnode;
            if let Some(id) = devnode::interface_instance_id(path) {
                return devnode::ancestors(&id, 16).iter().any(|s| {
                    let id = s.to_ascii_uppercase();
                    id.starts_with(r"BTHENUM\") || id.starts_with(r"BTHLEDEVICE\")
                });
            }
        }
        false
    }
    pub fn feedback(&mut self, plan: &crate::feedback::FeedbackPlan) {
        if let Some(steam) = &mut self.steam {
            if let Some(levels) = plan.rumble {steam.rumble(levels);}
            return;
        }
        if plan.clear_lightbar {
            self.backend.event_cancel_lightbar();
        }
        self.backend.event_feedback(&plan.pins());
    }
    pub fn stop_feedback(&mut self) {
        if let Some(steam) = &mut self.steam {steam.stop();return;}
        self.backend.event_stop_feedback();
    }
    #[cfg(windows)]
    pub fn send_dualsense_effect(&mut self, report: &[u8; 47]) -> Result<()> {
        use flexinput_devices::sdl_sys::{gamepad, joystick::SDL_JoystickID};
        let id = self.selected.context("Selected input is unavailable")?;
        // The SDL owner serializes lookup and write with device discovery and close.
        let pad = unsafe { gamepad::SDL_GetGamepadFromID(SDL_JoystickID(id)) };
        anyhow::ensure!(
            !pad.is_null() && unsafe { gamepad::SDL_SendGamepadEffect(pad, report.as_ptr().cast(), 47) },
            "DualSense 反馈写入失败，请检查实体手柄的 SDL HID 接口"
        );
        Ok(())
    }
    pub fn snapshot(&self) -> Vec<InputEvent> {
        if let Some(steam) = &self.steam {return steam.snapshot().into_iter().map(input_event).collect();}
        if let Some(native) = &self.native { return native.snapshot().into_iter().map(input_event).collect(); }
        self.backend
            .event_snapshot()
            .into_iter()
            .map(input_event)
            .collect()
    }
    pub fn is_connected(&self) -> bool {
        if let Some(steam) = &self.steam {return steam.connected();}
        if let Some(native) = &self.native { return native.connected; }
        self.backend.event_connected()
    }
    pub fn version(&self) -> i32 {
        flexinput_devices::sdl_sys::version::SDL_GetVersion()
    }
    /// Thread-safe SDL clock. Call only while the input session owns the loaded DLL.
    pub fn now_ns() -> u64 {
        SdlBackend::event_now_ns()
    }
    pub fn poll_events(&mut self) -> Result<()> {
        self.poll_timed().map(|_| ())
    }
    pub fn poll_timed(&mut self) -> Result<[std::time::Duration; 3]> {
        if let Some(steam) = &mut self.steam {
            let start = std::time::Instant::now();
            steam.poll(&mut self.raw_batch);
            return Ok([start.elapsed(),Default::default(),Default::default()]);
        }
        let mut timing = self.backend.update_events_timed().map_err(event_error)?;
        if let Some(native) = &mut self.native {
            let start = std::time::Instant::now();
            // Drain SDL's parallel copy so it cannot accumulate or replay.
            if let Err(e) = self.backend.take_raw_batch(&mut self.raw_batch) {
                self.selected.and_then(flexinput_devices::raw::acknowledge_overflow).ok_or_else(||event_error(e))?;
            }
            self.raw_batch.clear();
            native.poll(&mut self.raw_batch)?;
            timing[0] += start.elapsed();
        }
        Ok(timing)
    }
    /// The provider lock covers just the queue swap, including on bursty polls.
    /// A nonzero loss count requires a neutral barrier and a new snapshot.
    /// Only acknowledge the selected FIFO's sticky overflow. Propagate SDL
    /// errors and undrained batches unchanged.
    pub fn drain_capture_batch(&mut self) -> Result<(usize, impl Iterator<Item = InputEvent> + '_)> {
        let lost = match self.native.as_ref() {
            Some(_) => 0,
            None if self.steam.is_some() => 0,
            None => match self.backend.take_raw_batch(&mut self.raw_batch) {
            Ok(()) => 0,
            Err(error) if self.raw_batch.is_empty() => self.selected
                .and_then(flexinput_devices::raw::acknowledge_overflow)
                .ok_or_else(|| event_error(error))?,
            Err(error) => return Err(event_error(error)),
            },
        };
        Ok((lost, self.raw_batch.drain(..).map(input_event)))
    }
    pub fn take_event(&self) -> Result<Option<InputEvent>> {
        Ok(self
            .backend
            .take_raw_event()
            .map_err(event_error)?
            .map(input_event))
    }
    fn error(&self) -> String {
        string(flexinput_devices::sdl_sys::error::SDL_GetError())
    }
    /// SDL's virtual input exists ONLY inside this process. It is not an OS
    /// controller. Exercises the actual DLL/event ABI without moving the mouse.
    pub fn synthetic_trace(&mut self) -> Result<Vec<InputEvent>> {
        if self.selected.is_some() {
            bail!("Synthetic test requires an unselected SDL session");
        }
        let attach = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(*const VirtualDesc) -> u32>(
                    b"SDL_AttachVirtualJoystick\0",
                )?
        };
        let detach = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(u32) -> bool>(b"SDL_DetachVirtualJoystick\0")?
        };
        let open = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(u32) -> Pad>(b"SDL_OpenJoystick\0")?
        };
        let close = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(Pad)>(b"SDL_CloseJoystick\0")?
        };
        let button = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(Pad, i32, bool) -> bool>(
                    b"SDL_SetJoystickVirtualButton\0",
                )?
        };
        let axis = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(Pad, i32, i16) -> bool>(
                    b"SDL_SetJoystickVirtualAxis\0",
                )?
        };
        let sensor = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(Pad, i32, u64, *const f32, i32) -> bool>(
                    b"SDL_SendJoystickVirtualSensorData\0",
                )?
        };
        let touch = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn(Pad, i32, i32, bool, f32, f32, f32) -> bool>(
                    b"SDL_SetJoystickVirtualTouchpad\0",
                )?
        };
        let update = unsafe {
            *self
                ._library
                .get::<unsafe extern "C" fn()>(b"SDL_UpdateJoysticks\0")?
        };
        let sensors = [
            VirtualSensor {
                kind: 2,
                rate: 1000.0,
            },
            VirtualSensor {
                kind: 1,
                rate: 1000.0,
            },
        ];
        let touchpads = [
            flexinput_devices::sdl_sys::joystick::SDL_VirtualJoystickTouchpadDesc {
                nfingers: 2,
                ..Default::default()
            },
        ];
        let desc = VirtualDesc {
            version: std::mem::size_of::<VirtualDesc>() as u32,
            kind: 1,
            padding: 0,
            vendor: 0,
            product: 0,
            axes: 6,
            buttons: 15,
            balls: 0,
            hats: 0,
            touchpads_count: 1,
            sensors_count: 2,
            padding2: [0; 2],
            button_mask: 0x7fff,
            axis_mask: 0x3f,
            name: c"Studio internal SDL input test".as_ptr(),
            touchpads: touchpads.as_ptr().cast(),
            sensors: sensors.as_ptr(),
            userdata: std::ptr::null_mut(),
            callbacks: [std::ptr::null(); 8],
        };
        let id = unsafe { attach(&desc) };
        if id == 0 {
            bail!("Attach synthetic SDL input: {}", self.error());
        }
        let mut guard = VirtualGuard {
            id,
            joystick: std::ptr::null_mut(),
            close,
            detach,
        };
        let device = self.select(id, true, true)?;
        self.set_sensors(false, false)?;
        anyhow::ensure!(
            self.backend.event_sensors_enabled() == [false; 2],
            "UI navigation must disable sensors"
        );
        self.set_sensors(true, true)?;
        anyhow::ensure!(
            self.backend.event_sensors_enabled() == [true; 2],
            "Gyro selection must enable both virtual sensors"
        );
        anyhow::ensure!(
            device.origin == InputOrigin::Virtual,
            "SDL virtual device not identified"
        );
        guard.joystick = unsafe { open(id) };
        if guard.joystick.is_null() {
            bail!("Open synthetic joystick: {}", self.error());
        }
        self.poll_events()?;
        for _ in 0..10000 {
            if self.take_event()?.is_none() {
                break;
            }
        }
        // All three sensor reports arrive before a poll, including identical
        // first/second values. Latest-state polling would lose two of them.
        for (i, value) in [
            -std::f32::consts::FRAC_PI_2,
            -std::f32::consts::FRAC_PI_2,
            -std::f32::consts::FRAC_PI_4,
        ]
        .iter()
        .enumerate()
        {
            let acceleration = [0., 9.80665, 0.];
            if !unsafe {
                sensor(
                    guard.joystick,
                    1,
                    (i as u64 + 1) * 1_000_000,
                    acceleration.as_ptr(),
                    3,
                )
            } {
                bail!("Inject accelerometer: {}", self.error());
            }
            let data = [0.0, *value, 0.0];
            if !unsafe {
                sensor(
                    guard.joystick,
                    2,
                    (i as u64 + 1) * 1_000_000,
                    data.as_ptr(),
                    3,
                )
            } {
                bail!("Inject sensor: {}", self.error());
            }
        }
        if !unsafe { button(guard.joystick, 0, true) } {
            bail!("Inject button down");
        }
        unsafe {
            update();
        }
        if !unsafe { button(guard.joystick, 0, false) } {
            bail!("Inject button up");
        }
        if !unsafe { axis(guard.joystick, 1, -32768) } {
            bail!("Inject stick");
        }
        unsafe {
            update();
        }
        for (down, x, y) in [(true, 0.5, 0.5), (true, 0.6, 0.5), (false, 0.6, 0.5)] {
            anyhow::ensure!(
                unsafe { touch(guard.joystick, 0, 0, down, x, y, if down { 1. } else { 0. }) },
                "Synthetic SDL touch injection failed"
            );
            unsafe {
                update();
            }
        }
        let mut events = vec![];
        self.poll_events()?;
        anyhow::ensure!(
            !unsafe { SDL_HasEvent(SDL_EVENT_GAMEPAD_UPDATE_COMPLETE.0) },
            "Synthetic updates left gamepad completion markers in the SDL queue"
        );
        for _ in 0..10000 {
            let Some(event) = self.take_event()? else {
                break;
            };
            events.push(event);
        }
        let gyro: Vec<_> = events
            .iter()
            .filter_map(|event| {
                if let InputEvent::Gyro { time, value } = event {
                    Some((time, value))
                } else {
                    None
                }
            })
            .collect();
        if gyro.len() != 3 {
            bail!("SDL delivered {} of 3 synthetic gyro samples", gyro.len());
        }
        let acceleration: Vec<_> = events
            .iter()
            .filter_map(|event| {
                if let InputEvent::Accel { time, value } = event {
                    Some((time, value))
                } else {
                    None
                }
            })
            .collect();
        anyhow::ensure!(acceleration.len() == 3, "SDL lost accelerometer samples");
        for (i, (time, value)) in acceleration.iter().enumerate() {
            anyhow::ensure!(
                time.sensor_ns == (i as u64 + 1) * 1_000_000 && (value[1] - 9.80665).abs() < 1e-5,
                "SDL acceleration value or timestamp changed"
            );
        }
        for (i, (time, _)) in gyro.iter().enumerate() {
            if time.sensor_ns != (i as u64 + 1) * 1_000_000 || time.host_ns == 0 {
                bail!("SDL sensor timestamp was not preserved");
            }
        }
        let edges: Vec<bool> = events
            .iter()
            .filter_map(|event| {
                if let InputEvent::Button { index: 0, down, .. } = event {
                    Some(*down)
                } else {
                    None
                }
            })
            .collect();
        if edges != [true, false] {
            bail!("SDL lost a button edge: {edges:?}");
        }
        if !events.iter().any(|event| {
            matches!(
                event,
                InputEvent::Axis {
                    index: 1,
                    value: -32768,
                    ..
                }
            )
        }) {
            bail!("SDL lost the stick event");
        }
        let contacts: Vec<_> = events
            .iter()
            .filter_map(|event| {
                if let InputEvent::Touch {
                    pad,
                    finger,
                    active,
                    x,
                    y,
                    time,
                    ..
                } = event
                {
                    Some((*pad, *finger, *active, *x, *y, time.host_ns))
                } else {
                    None
                }
            })
            .collect();
        anyhow::ensure!(
            contacts.len() == 3
                && contacts[0].2
                && contacts[1].2
                && !contacts[2].2
                && contacts.iter().all(|c| c.0 == 0 && c.1 == 0 && c.5 > 0),
            "SDL lost touch FIFO transitions: {contacts:?}"
        );
        anyhow::ensure!(
            (contacts[1].3 - 0.6).abs() < 0.00001,
            "SDL touch coordinates were not preserved"
        );
        Ok(events)
    }
}

fn input_event(event: RawEvent) -> InputEvent {
    let convert = |time: flexinput_devices::raw::SampleTime| SampleTime {
        host_ns: time.host_ns,
        sensor_ns: time.sensor_ns,
    };
    match event {
        RawEvent::Button { time, index, down } => InputEvent::Button {
            time: convert(time),
            index,
            down,
        },
        RawEvent::Axis { time, index, value } => InputEvent::Axis {
            time: convert(time),
            index,
            value,
        },
        RawEvent::Gyro { time, value } => InputEvent::Gyro {
            time: convert(time),
            value,
        },
        RawEvent::Touch {
            time,
            pad,
            finger,
            active,
            x,
            y,
            pressure,
        } => InputEvent::Touch {
            time: convert(time),
            pad,
            finger,
            active,
            x,
            y,
            pressure,
        },
        RawEvent::Accel { time, value } => InputEvent::Accel {
            time: convert(time),
            value,
        },
        RawEvent::Disconnected { time } => InputEvent::Disconnected {
            time: convert(time),
        },
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use flexinput_devices::sdl_sys::events::{
        SDL_Event as Event, SDL_GamepadAxisEvent as AxisEvent,
        SDL_GamepadButtonEvent as ButtonEvent, SDL_GamepadSensorEvent as SensorEvent,
    };
    #[test]
    fn companion_is_filtered_by_name_without_device_ancestry() {
        for name in ["HIDMaestro XInput Companion", "hidmaestro", "Controller (HidMaestro)"] {
            assert!(hidmaestro_output(name));
        }
        for name in ["Flydigi Apex 6", "XInput Controller", "Wireless Controller", "Xbox 360 Controller"] {
            assert!(!hidmaestro_output(name));
        }
    }
    #[test]
    fn hidmaestro_root_and_software_nodes_are_never_physical_inputs() {
        for name in [
            r"ROOT\HIDCLASS\MS0123",
            r"SWD\HIDMAESTRO\MS0123",
            r"SWD\HIDMAESTRO_KBM\MS0123",
            r"ROOT\VIGEMBUS\0000",
        ] {
            assert!(virtual_device_ancestor(name), "{name}");
        }
        assert!(!virtual_device_ancestor(r"USB\VID_054C&PID_09CC\REAL_DS4"));
    }
    #[test]
    fn abi_matches_sdl3_headers() {
        assert_eq!(std::mem::size_of::<Event>(), 128);
        assert_eq!(std::mem::align_of::<Event>(), 8);
        assert_eq!(std::mem::size_of::<SensorEvent>(), 48);
        assert_eq!(std::mem::offset_of!(SensorEvent, sensor_timestamp), 40);
        assert_eq!(std::mem::offset_of!(AxisEvent, value), 24);
        assert_eq!(std::mem::offset_of!(ButtonEvent, down), 21);
        assert_eq!(std::mem::size_of::<VirtualDesc>(), 136);
        assert_eq!(std::mem::offset_of!(VirtualDesc, callbacks), 72);
    }
}
