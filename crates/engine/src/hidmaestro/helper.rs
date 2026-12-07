use super::*;
use flexinput_hidmaestro::{
    claims, identity, orchestrator as nodes, OutputSection, Profile, ShmError,
};
use std::collections::HashSet;
use transport::OwnerPipe;

fn xusb_ready(diag: &nodes::NodeDiag) -> bool {
    diag.started && diag.problem == 0 && diag.xusb_interfaces + diag.xusb_interfaces_child > 0
}

// CreateFileMapping opens *and clears* an existing section in the pinned SDK.
// A released index claim does not mean the old driver has closed its handles.
// Check only after acquiring the claim. Access denied and partial objects are busy.
fn transport_is_free(index: u32) -> bool {
    const NOT_FOUND: u32 = windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    matches!(InputSection::open(index), Err(ShmError::Mapping(NOT_FOUND)))
        && matches!(DeliveryAck::open(index), Err(ShmError::Mapping(NOT_FOUND)))
        && matches!(
            OutputSection::open(index),
            Err(ShmError::Mapping(NOT_FOUND))
        )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Handshake {
    NoHid,
    HidProtocol,
    NoXusb,
    XusbProtocol,
    Release,
    Ready,
}

impl Handshake {
    fn check(hid: u32, xusb: u32, needs_xusb: bool, release: bool) -> Self {
        if hid == 0 {
            Self::NoHid
        } else if !(4..=5).contains(&hid) {
            Self::HidProtocol
        } else if needs_xusb && xusb == 0 {
            Self::NoXusb
        } else if needs_xusb && xusb != 4 {
            Self::XusbProtocol
        } else if !release {
            Self::Release
        } else {
            Self::Ready
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::NoHid => "HID 驱动握手超时，未收到协议版本",
            Self::HidProtocol => "HID 驱动协议不匹配，需要协议 4 或 5",
            Self::NoXusb => "XInput 驱动握手超时，未收到协议版本",
            Self::XusbProtocol => "XInput 驱动协议不匹配，需要协议 4",
            Self::Release => "驱动已响应，但输出释放保护未就绪",
            Self::Ready => unreachable!(),
        }
    }
}

struct Device {
    index: u32,
    token: String,
    instance: Option<String>,
    input: InputSection,
    _output: Option<OutputSection>,
    neutral: Vec<u8>,
    gip: Option<[u8; 14]>,
    node_handle: Option<nodes::SwdHandle>,
    companion: Option<nodes::SwdHandle>,
    companion_instance: Option<String>,
    _owners: Vec<OwnerPipe>,
    _claim: claims::Claim,
}
impl Device {
    fn create(
        mut profile: Profile,
        device_id: &str,
        target: GamepadTarget,
        mut first: u32,
    ) -> Result<Self> {
        if target == GamepadTarget::None {
            let name = if device_id == "motion-studio.keyboard" {
                "Motion Studio Virtual Keyboard"
            } else {
                "Motion Studio Virtual Mouse"
            };
            profile.name = name.into();
            profile.product_string = Some(name.into());
            profile.device_description = Some(name.into());
        }
        let endpoint = match target {
            GamepadTarget::DualShock4 => "DualShock 4",
            GamepadTarget::Xbox360 => "Xbox 360",
            GamepadTarget::None if device_id == "motion-studio.keyboard" => "虚拟键盘",
            GamepadTarget::None => "虚拟鼠标",
            GamepadTarget::DualSense => bail!("手柄输出类型无效"),
        };
        let mut retried = false;
        loop {
            let (mut device, ack) = Self::attach(&profile, device_id, target, first)?;
            let deadline = Instant::now() + Duration::from_secs(6);
            let (phase, h, release) = loop {
                let h = device
                    .input
                    .driver_half()
                    .context("HIDMaestro 版本通道不可用")?;
                if h.driver_config_error != 0 || h.companion_config_error != 0 {
                    bail!(
                        "HIDMaestro {} 配置失败：HID {} / XInput {}",
                        endpoint,
                        h.driver_config_error,
                        h.companion_config_error
                    );
                }
                let release = ack.release_on_exit_supported();
                let phase = Handshake::check(
                    h.driver_protocol,
                    h.companion_protocol,
                    profile.requires_xusb_companion,
                    release,
                );
                if phase == Handshake::Ready {
                    device.verify_xusb()?;
                    return Ok(device);
                }
                if Instant::now() >= deadline {
                    break (phase, h, release);
                }
                std::thread::sleep(Duration::from_millis(10));
            };
            let instance = if matches!(phase, Handshake::NoXusb | Handshake::XusbProtocol) {
                device.companion_instance.as_deref()
            } else {
                device.instance.as_deref()
            };
            let diag = nodes::node_diag(instance.context("HIDMaestro 设备节点不可用")?);
            // Retry a silent, started ROOT pad once, before the client can send
            // any output. Never retry a known incompatibility or bypass release.
            if !retried
                && phase == Handshake::NoHid
                && target != GamepadTarget::None
                && !profile.own_container
                && diag.started
                && diag.problem == 0
                && matches!(h.companion_protocol, 0 | 4)
            {
                drop(ack);
                first = (device.index + 1) % claims::INDEX_LIMIT;
                if device.retire() {
                    retried = true;
                    continue;
                }
            }
            let [major, minor, patch] = h.driver_version;
            bail!(
                "HIDMaestro {}：{}（HID={}，XInput={}，release={}，driver={}.{}.{}，started={}，problem={}，index={}，retry={}）",
                endpoint, phase.message(), h.driver_protocol, h.companion_protocol, release,
                major, minor, patch, diag.started, diag.problem, device.index, retried
            );
        }
    }

    fn attach(
        profile: &Profile,
        device_id: &str,
        target: GamepadTarget,
        first: u32,
    ) -> Result<(Self, DeliveryAck)> {
        let used: HashSet<_> = nodes::list_hidmaestro_devices()
            .iter()
            .map(|d| d.index)
            .collect();
        let (index, claim) = (first..claims::INDEX_LIMIT)
            .chain(0..first)
            .filter(|i| !used.contains(i) && !claims::legacy_owner_holds(*i))
            .find_map(|i| {
                let claim = claims::claim_index(i).ok()?;
                transport_is_free(i).then_some((i, claim))
            })
            .context("没有可用的 HIDMaestro 控制器索引")?;
        let token = identity::new_token();
        let owners = transport::owner_pipes(index)?;
        let input = InputSection::create(index, identity::tag(&token))?;
        let (neutral, gip) = if target == GamepadTarget::None {
            (vec![0; profile.input_report_size], None)
        } else {
            reports::pad_report(profile, PadState::default())
        };
        let mut device = Self {
            index,
            token,
            instance: None,
            input,
            _output: OutputSection::create(index).ok(),
            neutral,
            gip,
            node_handle: None,
            companion: None,
            companion_instance: None,
            _owners: owners,
            _claim: claim,
        };
        claims::add_controller(&device.token, index, device_id);
        identity::write_entry(&device.token, index)
            .map_err(|e| anyhow::anyhow!("HIDMaestro identity: {e}"))?;
        device
            .input
            .write_frame(&device.neutral, device.gip.as_ref());
        let mut ack = DeliveryAck::open(index)?;
        // Release frames contain the complete HID report, including a nonzero RID.
        let mut release = device.neutral.clone();
        if profile.report.report_id != 0 {
            release.insert(0, profile.report.report_id);
        }
        ack.arm_release(&[release]);
        if profile.own_container {
            let (created, handle, _) =
                nodes::create_own_container_node(profile, index, device_id, &device.token)?;
            device.instance = Some(created.instance_id);
            device.node_handle = Some(handle);
        } else {
            let inf = install::installed_inf_path().context("Missing HIDMaestro INF")?;
            let created = nodes::create_device_node(
                profile,
                &inf.display().to_string(),
                index,
                device_id,
                &device.token,
            )?;
            device.instance = Some(created.instance_id);
        }
        claims::set_controller_instance(&device.token, device.instance.as_ref().unwrap());
        if profile.requires_xusb_companion {
            let inf = install::installed_xusb_inf_path().context("Missing XInput companion INF")?;
            let (created, handle) = nodes::create_xusb_companion_node(
                profile,
                &inf.display().to_string(),
                index,
                &device.token,
            )?;
            device.companion = Some(handle);
            device.companion_instance = Some(created);
        }
        Ok((device, ack))
    }
    fn verify_xusb(&self) -> Result<()> {
        if let Some(instance) = &self.companion_instance {
            let diag = nodes::node_diag(instance);
            anyhow::ensure!(xusb_ready(&diag),
                "虚拟 Xbox 的 XInput 接口未就绪：started={}，problem={}，本设备接口={}，子设备接口={}；请检查 HIDMaestro XInput 组件",
                diag.started,diag.problem,diag.xusb_interfaces,diag.xusb_interfaces_child);
        }
        Ok(())
    }
    fn retire(&mut self) -> bool {
        let Some(instance) = self.instance.take() else {
            return true;
        };
        // Reopen to pick up the worker's latest sequence before becoming writer.
        if let Ok(mut input) = InputSection::open(self.index) {
            input.write_frame(&self.neutral, self.gip.as_ref());
            if let Ok(ack) = DeliveryAck::open(self.index) {
                let _ = ack.wait_for(&input, Duration::from_millis(50));
            }
        }
        self.companion.take();
        self.node_handle.take().is_some()
            || matches!(nodes::remove_device_node(&instance), Ok(true))
    }
}
impl Drop for Device {
    fn drop(&mut self) {
        self.retire();
        identity::delete_entry(&self.token);
        claims::remove_controller(&self.token);
    }
}
struct OutputDevices {
    keyboard: Device,
    mouse: Device,
    pad: Option<Device>,
    next_pad_index: u32,
}
impl OutputDevices {
    fn info(&self) -> Devices {
        Devices {
            keyboard: self.keyboard.index,
            mouse: self.mouse.index,
            pad: self.pad.as_ref().map(|p| p.index),
            protected: [&self.keyboard, &self.mouse]
                .into_iter()
                .chain(self.pad.iter())
                .flat_map(|d| {
                    d.instance
                        .iter()
                        .chain(d.companion_instance.iter())
                        .cloned()
                })
                .collect(),
        }
    }
    fn configure(&mut self, target: GamepadTarget) -> Result<()> {
        self.pad.take();
        if let Some(profile) = reports::profile(target) {
            let pad = Device::create(
                profile,
                "motion-studio.gamepad",
                target,
                self.next_pad_index,
            )?;
            self.next_pad_index = (pad.index + 1) % claims::INDEX_LIMIT;
            self.pad = Some(pad);
        }
        Ok(())
    }
}
pub(super) fn run(parent_pid: u32, token: &str, mode: HelperMode) -> Result<()> {
    let parent = Process::open(parent_pid)?;
    let mut pipe = Pipe::connect(token, parent_pid)?;
    if !matches!(
        pipe.receive::<Control>(&parent, Duration::from_secs(5))?,
        Control::Begin {}
    ) {
        bail!("Invalid output handshake");
    }
    let result = (|| -> Result<()> {
        if mode == HelperMode::Maintain {
            return super::maintenance::serve(&mut pipe, &parent);
        }
        probe()?;
        let _output_lease = transport::OutputLease::acquire()?;
        claims::take_owner()
            .map_err(|e| anyhow::anyhow!("HIDMaestro ownership claim failed: {e}"))?;
        // Only MS identity tokens are ours. A previous killed helper can leave
        // ROOT gamepad nodes; an index claim is required before touching one.
        for d in nodes::list_hidmaestro_devices()
            .into_iter()
            .filter(|d| identity::is_ours(identity::token_of(&d.instance_id)))
        {
            if claims::legacy_owner_holds(d.index) {
                continue;
            }
            if let Ok(_claim) = claims::claim_index(d.index) {
                let _ = nodes::remove_device_node(&d.instance_id);
                identity::delete_entry(identity::token_of(&d.instance_id));
            }
        }
        let keyboard = Device::create(
            Profile::from_json(flexinput_hidmaestro::profile::presets::KEYBOARD_JSON)?,
            "motion-studio.keyboard",
            GamepadTarget::None,
            0,
        )?;
        let mouse = Device::create(
            Profile::from_json(flexinput_hidmaestro::profile::presets::MOUSE_JSON)?,
            "motion-studio.mouse",
            GamepadTarget::None,
            0,
        )?;
        let mut devices = OutputDevices {
            keyboard,
            mouse,
            pad: None,
            next_pad_index: 0,
        };
        pipe.send(&Reply::Ready {
            devices: devices.info(),
        })?;
        let mut last = Instant::now();
        loop {
            if !parent.alive() || last.elapsed() >= LEASE_TIMEOUT {
                break;
            }
            match pipe.poll::<Control>()? {
                Some(Control::Heartbeat {}) => {
                    if let Some(pad) = &devices.pad {
                        pad.verify_xusb()?;
                    }
                    pipe.send(&Reply::Ok)?;
                    last = Instant::now();
                }
                Some(Control::Configure { target }) => {
                    devices.configure(target)?;
                    pipe.send(&Reply::Ready {
                        devices: devices.info(),
                    })?;
                    last = Instant::now();
                }
                Some(Control::Shutdown {}) => break,
                Some(Control::Begin {}) => bail!("Duplicate output handshake"),
                None => std::thread::sleep(Duration::from_millis(10)),
            }
        }
        // devices drop before the owner claim/record is relinquished.
        drop(devices);
        Ok(())
    })();
    claims::delete_own_record();
    if let Err(error) = &result {
        let _ = pipe.send(&Reply::Error {
            message: format!("{error:#}"),
        });
    }
    result
}

pub(super) fn remove_idle_driver() -> Result<()> {
    if claims::other_live_owner().is_some()
        || nodes::list_hidmaestro_devices().iter().any(|node| {
            claims::legacy_owner_holds(node.index)
                || nodes::node_diag(&node.instance_id).started
        })
    {
        bail!("HIDMaestro 仍有虚拟设备正在使用。请先关闭使用这些设备的软件，再卸载。");
    }
    if flexinput_hidmaestro::deploy::uninstall_driver().is_err() {
        remove_registered_packages()?;
        if flexinput_hidmaestro::deploy::uninstall_driver().is_err() {
            bail!("Windows 仍有 HIDMaestro 驱动包残留，请重启后重新检测。");
        }
    }
    Ok(())
}

// Only for broken OEM registrations that FlexInput cannot identify by INF content.
fn remove_registered_packages() -> Result<()> {
    use std::{os::windows::ffi::OsStringExt, os::windows::process::CommandExt};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
    }
    let mut dir = [0u16; 512];
    let len = unsafe { GetSystemDirectoryW(dir.as_mut_ptr(), dir.len() as u32) } as usize;
    if len == 0 || len >= dir.len() {
        bail!("Cannot locate Windows system directory");
    }
    let exe =
        std::path::PathBuf::from(std::ffi::OsString::from_wide(&dir[..len])).join("pnputil.exe");
    let run = |args: &[&str]| {
        std::process::Command::new(&exe)
            .creation_flags(0x08000000)
            .args(args)
            .output()
    };
    let enumerate = || -> Result<Vec<(bool, String)>> {
        let output = run(&["/enum-drivers"])?;
        if !output.status.success() {
            bail!("Windows 无法枚举驱动包，请检查系统驱动存储。");
        }
        // Use only ASCII field values. Never pass a translated label or arbitrary
        // output through a shell. Unknown formats must not select a package.
        let text = String::from_utf8_lossy(&output.stdout).replace("\r\n", "\n");
        let mut packages = Vec::new();
        for block in text.split("\n\n") {
            let mut fields = block.lines().filter_map(|line| {
                line.split_once(':')
                    .map(|(_, v)| v.trim().to_ascii_lowercase())
            });
            let (Some(name), Some(original), Some(provider)) =
                (fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            let Some(number) = name
                .strip_prefix("oem")
                .and_then(|s| s.strip_suffix(".inf"))
            else {
                continue;
            };
            if number.is_empty()
                || !number.bytes().all(|b| b.is_ascii_digit())
                || provider != "hidmaestro"
            {
                continue;
            }
            match original.as_str() {
                "hidmaestro_xusb.inf" => packages.push((false, name)),
                "hidmaestro.inf" => packages.push((true, name)),
                _ => {}
            }
        }
        packages.sort();
        Ok(packages)
    };
    for package in enumerate()? {
        if !enumerate()?.contains(&package) {
            continue;
        }
        let result = run(&["/delete-driver", &package.1, "/uninstall"])?;
        if result.status.code() == Some(3010) {
            bail!("请重启 Windows 后重新检测 HIDMaestro，再继续操作。");
        }
        if !result.status.success() {
            bail!(
                "Windows could not remove {} ({}).",
                package.1,
                result.status
            );
        }
    }
    if !enumerate()?.is_empty() {
        bail!("Windows 仍有 HIDMaestro 驱动包残留，请重启后重新检测。");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn handshake_identifies_missing_stage_and_never_skips_release() {
        use Handshake::*;
        assert_eq!(Handshake::check(0, 0, false, false), NoHid);
        assert_eq!(Handshake::check(6, 4, true, true), HidProtocol);
        assert_eq!(Handshake::check(5, 0, true, true), NoXusb);
        assert_eq!(Handshake::check(5, 3, true, true), XusbProtocol);
        for hid in [4, 5] {
            assert_eq!(Handshake::check(hid, 0, false, false), Release);
            assert_eq!(Handshake::check(hid, 0, false, true), Ready);
            assert_eq!(Handshake::check(hid, 4, true, false), Release);
            assert_eq!(Handshake::check(hid, 4, true, true), Ready);
        }
    }

    #[test]
    fn unrelated_xinput_interfaces_never_prove_our_companion_ready() {
        let mut diag = nodes::NodeDiag {
            status: Some(0),
            problem: 0,
            started: true,
            xusb_interfaces: 0,
            xusb_interfaces_child: 0,
            xusb_interfaces_global: 4,
            driver_inf: None,
        };
        assert!(!xusb_ready(&diag));
        diag.xusb_interfaces_child = 1;
        assert!(xusb_ready(&diag));
        diag.problem = 10;
        assert!(!xusb_ready(&diag));
        diag.problem = 0;
        diag.started = false;
        assert!(!xusb_ready(&diag));
    }
}
