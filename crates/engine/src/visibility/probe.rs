//! Isolated, passive output inspection. No arbitrary paths from the WebView,
//! HidHide configuration handle, SDL initialization or input/output provider.
use super::{
    policy::{contains, valid_physical_id},
    topology::{self, Node},
};
use crate::{
    engine::PadState,
    hidmaestro::{
        stick_readback::{self, Readback},
        transport::{Pipe, Process},
    },
    output::GamepadBackend,
    profile::GamepadTarget,
    protocol::Status,
};
use anyhow::{ensure, Result};
use flexinput_devices::{devnode, gilrs_backend::NativeXInput, gyro::sony_usb_pins};
use flexinput_hidmaestro::identity;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{self, Read},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
    System::Threading::{GetCurrentProcess, OpenProcessToken, CREATE_NO_WINDOW},
};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    kind: GamepadTarget,
    protected: Vec<String>,
    hidden: Vec<String>,
    exempt: Option<bool>,
    // Without a lease, the selected device can still be subject to manual rules.
    input: Option<(String, Option<String>)>,
}

impl Target {
    // Always derived from the desktop's engine snapshot, never caller-supplied IDs.
    pub fn from_status(status: &Status) -> Option<Self> {
        let output = status.output_gamepad.as_ref()?;
        if status.state != "running"
            || !status.emitting
            || status.binding_capture
            || status.ui_navigation
            || !output.connected
            || output.protected_devices.is_empty()
            || status.visibility.error.is_some()
            || !matches!(
                (output.target, output.backend),
                (
                    GamepadTarget::Xbox360 | GamepadTarget::DualShock4,
                    GamepadBackend::HidMaestro
                ) | (GamepadTarget::DualSense, GamepadBackend::UsbIp)
            )
        {
            return None;
        }
        let v = &status.visibility;
        Some(Self {
            kind: output.target,
            protected: output.protected_devices.clone(),
            hidden: if v.active {
                v.hidden_paths.clone()
            } else {
                Vec::new()
            },
            exempt: v.probe_exempt,
            input: status
                .device
                .as_ref()
                .filter(|d| !v.active && d.gamepad)
                .map(|d| (d.path.clone(), d.gameinput_container.clone())),
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Access {
    Off,
    OffOpen,
    OffDenied,
    Denied,
    Open,
    Unknown,
    Exempt,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    Missing,
    Ambiguous,
    Denied,
    Busy,
    Unreadable,
    Elevated,
    Waiting,
    Stale,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum XInput {
    Empty,
    Idle,
    Match,
    Multiple,
    Unconfirmed,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Reading {
    pub access: Access,
    pub pad: Option<PadState>,
    pub problem: Option<Problem>,
    pub xinput: Option<XInput>,
}

impl Reading {
    fn sample(access: Access, result: Result<PadState, Problem>, xinput: Option<XInput>) -> Self {
        Self {
            access,
            pad: result.ok(),
            problem: result.err(),
            xinput,
        }
    }
}

// The GUI owns a single short-lived process. Only one request can be in flight.
// The private pipe checks both PIDs, bounds message size and polls with a deadline.
pub struct Observer {
    child: Child,
    peer: Process,
    pipe: Pipe,
}
impl Drop for Observer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Observer {
    pub fn start(exe: &Path, target: &Target) -> Result<Self> {
        Self::launch(Command::new(exe), target)
    }
    fn launch(mut command: Command, target: &Target) -> Result<Self> {
        let token = uuid::Uuid::new_v4().simple().to_string();
        let pipe = Pipe::server(&token)?;
        let mut child = command
            .env("MS_PROBE_PARENT", std::process::id().to_string())
            .env("MS_PROBE_SESSION", &token)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()?;
        let peer = Process::open(child.id()).inspect_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
        })?;
        let mut session = Self { child, peer, pipe };
        session
            .pipe
            .accept(&session.peer, Instant::now() + Duration::from_secs(3))?;
        session.pipe.send(target)?;
        Ok(session)
    }
    pub fn sample(&mut self) -> Result<Reading> {
        self.pipe.send(&())?;
        self.pipe.receive(&self.peer, Duration::from_secs(3))
    }
    pub fn alive(&self) -> bool {
        self.peer.alive()
    }
}

fn ordinary_user() -> bool {
    let mut token = std::ptr::null_mut();
    let mut elevation = TOKEN_ELEVATION::default();
    let mut len = 0;
    // SAFETY: initialized stack output and exact size, closed token on every path.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut len,
        );
        CloseHandle(token);
        ok != 0 && elevation.TokenIsElevated == 0
    }
}

fn problem(error: io::Error) -> Problem {
    match error.raw_os_error() {
        Some(32 | 33) => Problem::Busy,
        Some(5) => Problem::Denied,
        _ if error.kind() == io::ErrorKind::NotFound => Problem::Missing,
        _ => Problem::Unreadable,
    }
}

fn interfaces(class: &windows_sys::core::GUID) -> Vec<(String, String)> {
    devnode::interface_list(class)
        .into_iter()
        .filter_map(|path| Some((devnode::interface_instance_id(&path)?, path)))
        .collect()
}

// Check the lease or, without a lease, the unambiguous plan for the selected
// device. Do not use a caller-supplied path as a file to open.
fn physical_access(
    target: &Target,
    nodes: &[Node],
    hid: &[(String, String)],
    xusb: &[(String, String)],
    check: impl FnMut(&str) -> io::Result<()>,
) -> Access {
    if target.hidden.is_empty() {
        let Some((path, container)) = &target.input else {
            return Access::Off;
        };
        let Ok((_, Ok(ids))) = topology::resolve(path, container.as_deref(), nodes) else {
            return Access::Off;
        };
        return match check_interfaces(&ids, nodes, hid, xusb, check) {
            Access::Open => Access::OffOpen,
            Access::Denied => Access::OffDenied,
            _ => Access::Off,
        };
    }
    match target.exempt {
        Some(true) => Access::Exempt,
        None => Access::Unknown,
        Some(false) => check_interfaces(&target.hidden, nodes, hid, xusb, check),
    }
}

// No reads on physical handles. Absence, sharing violations and lookup failures
// cannot prove hiding. A parent and its HID collection may both be in the plan.
fn check_interfaces(
    ids: &[String],
    nodes: &[Node],
    hid: &[(String, String)],
    xusb: &[(String, String)],
    mut check: impl FnMut(&str) -> io::Result<()>,
) -> Access {
    let mut checked = std::collections::HashSet::new();
    let mut complete = true;
    for id in ids {
        if !valid_physical_id(id) {
            return Access::Unknown;
        }
        let mut found = false;
        for node in nodes
            .iter()
            .filter(|n| n.is_below(id) && !n.is_virtual() && n.known && !n.other_input)
        {
            found = true;
            if !node.gaming {
                continue;
            }
            let mut matched = false;
            for (_, path) in hid
                .iter()
                .chain(xusb)
                .filter(|(key, _)| key.eq_ignore_ascii_case(&node.id))
            {
                matched = true;
                if !checked.insert(path) {
                    continue;
                }
                match check(path) {
                    Ok(()) => return Access::Open,
                    Err(e) if e.raw_os_error() == Some(5) => {}
                    Err(_) => complete = false,
                }
            }
            complete &= matched;
        }
        complete &= found;
    }
    if complete && !checked.is_empty() {
        Access::Denied
    } else {
        Access::Unknown
    }
}

// DS4 uses a game collection under the exact MS-owned root. DualSense uses
// the protected HID instance plus the expected composite USB parent serial.
fn sony_id<'a>(target: &Target, nodes: &'a [Node]) -> Result<&'a str, Problem> {
    let serial = flexinput_usbip::serial_for(crate::dualsense::KEY);
    let mut matches = nodes.iter().filter(|node| {
        if !node.gaming || node.other_input || node.xinput || !node.known || !node.is_virtual() {
            return false;
        }
        match target.kind {
            GamepadTarget::DualShock4 => node.parents.iter().any(|id| {
                let up = id.to_ascii_uppercase();
                contains(&target.protected, id)
                    && up.starts_with(r"ROOT\HIDCLASS\")
                    && identity::is_ours(identity::token_of(id))
            }),
            GamepadTarget::DualSense => {
                contains(&target.protected, &node.id)
                    && node.parents.iter().any(|p| {
                        p.to_ascii_uppercase().starts_with(r"USB\VID_")
                            && identity::token_of(p).eq_ignore_ascii_case(&serial)
                    })
            }
            _ => false,
        }
    });
    let node = matches.next().ok_or(Problem::Missing)?;
    if matches.next().is_some() {
        return Err(Problem::Ambiguous);
    }
    Ok(&node.id)
}

fn sony_pad(bytes: &[u8], dualsense: bool) -> Option<PadState> {
    if bytes.len() != 64 {
        return None;
    }
    let mut pad = PadState::default();
    for (_, pin, value) in sony_usb_pins(bytes, dualsense)? {
        if pin == "btn_mute" {
            pad.mic_mute = value.as_bool();
        } else {
            pad.set(&pin, value);
        }
    }
    Some(pad)
}

// The virtual HID can be silent. Its blocking reader lives only inside the
// disposable process. The IPC/expiry loop never waits on ReadFile.
// Drain high-rate reports without building a list of pins per USB packet.
// Decode on demand only. No IMU reports are forwarded to the GUI.
type Latest = Arc<Mutex<(Instant, Result<[u8; 64], Problem>)>>;
fn sony_reader(mut file: File) -> Result<Latest, Problem> {
    let latest = Arc::new(Mutex::new((Instant::now(), Err(Problem::Waiting))));
    let sink = latest.clone();
    thread::Builder::new()
        .name("probe-sony".into())
        .spawn(move || {
            let mut bytes = [0; 64];
            loop {
                let frame = match file.read(&mut bytes) {
                    Ok(64) => Ok(bytes),
                    Ok(_) => Err(Problem::Unreadable),
                    Err(e) => Err(problem(e)),
                };
                let Ok(mut guard) = sink.lock() else { break };
                *guard = (Instant::now(), frame);
                if frame.is_err() {
                    break;
                }
            }
        })
        .map_err(problem)?;
    Ok(latest)
}

fn compare_xinput(owned: PadState, slots: impl Iterator<Item = NativeXInput>) -> XInput {
    let mut seen = 0;
    let mut matches = 0;
    let axes = [owned.left_x, owned.left_y, owned.right_x, owned.right_y];
    let triggers = [owned.left_trigger, owned.right_trigger];
    for candidate in slots {
        seen += 1;
        if (owned.buttons ^ candidate.buttons) & 0xf3ff == 0
            && candidate.sticks == axes
            && candidate.triggers == triggers
        {
            matches += 1;
        }
    }
    if seen == 0 {
        return XInput::Empty;
    }
    if owned.buttons & 0xf3ff == 0
        && triggers.iter().all(|t| *t < 10)
        && axes.iter().all(|v| v.unsigned_abs() < 3000)
    {
        return XInput::Idle;
    }
    match matches {
        0 => XInput::Unconfirmed,
        1 => XInput::Match,
        _ => XInput::Multiple,
    }
}

enum Source {
    Xbox(Readback, Instant),
    Sony(Latest, bool),
    Failed(Problem),
}
impl Source {
    fn open(target: &Target, nodes: &[Node], hid: &[(String, String)]) -> Result<Self, Problem> {
        match target.kind {
            GamepadTarget::Xbox360 => {
                stick_readback::owned_companion(&target.protected).ok_or(Problem::Ambiguous)?;
                let reader = Readback::open_checked(&target.protected).map_err(problem)?;
                NativeXInput::connected();
                Ok(Self::Xbox(reader, Instant::now()))
            }
            GamepadTarget::DualShock4 | GamepadTarget::DualSense => {
                let id = sony_id(target, nodes)?;
                let mut paths = hid.iter().filter(|(key, _)| key.eq_ignore_ascii_case(id));
                let (_, path) = paths.next().ok_or(Problem::Missing)?;
                if paths.next().is_some() {
                    return Err(Problem::Ambiguous);
                }
                let file = File::open(path).map_err(problem)?;
                Ok(Self::Sony(
                    sony_reader(file)?,
                    target.kind == GamepadTarget::DualSense,
                ))
            }
            _ => Err(Problem::Ambiguous),
        }
    }
    fn sample(&self, access: Access) -> Reading {
        let mut xinput = None;
        let sample = match self {
            Self::Failed(error) => Err(*error),
            Self::Xbox(reader, started) => reader
                .pad()
                .map(|pad| {
                    // Slot discovery is asynchronous. Allow the initial retries
                    // before warning about an empty XInput list.
                    let state = compare_xinput(pad, (0..4).filter_map(NativeXInput::read));
                    if state != XInput::Empty || started.elapsed() >= Duration::from_millis(1500) {
                        xinput = Some(state);
                    }
                    pad
                })
                .ok_or(Problem::Unreadable),
            Self::Sony(latest, dualsense) => match latest.lock().map(|guard| *guard) {
                Ok((time, Ok(_) | Err(Problem::Waiting)))
                    if time.elapsed() > Duration::from_secs(2) =>
                {
                    Err(Problem::Stale)
                }
                Ok((_, Ok(bytes))) => sony_pad(&bytes, *dualsense).ok_or(Problem::Unreadable),
                Ok((_, Err(reason))) => Err(reason),
                Err(_) => Err(Problem::Unreadable),
            },
        };
        Reading::sample(access, sample, xinput)
    }
}

fn next<T: serde::de::DeserializeOwned>(pipe: &mut Pipe, parent: &Process) -> Result<T> {
    let until = Instant::now() + Duration::from_secs(2);
    while parent.alive() && Instant::now() < until {
        if let Some(message) = pipe.poll()? {
            return Ok(message);
        }
        thread::sleep(Duration::from_millis(5));
    }
    anyhow::bail!("Observer session ended")
}

pub fn run() -> Result<()> {
    serve(inspect)
}

fn serve(open: impl FnOnce(&Target) -> (Source, Access)) -> Result<()> {
    let parent_pid = std::env::var("MS_PROBE_PARENT")?.parse()?;
    let token = std::env::var("MS_PROBE_SESSION")?;
    let parent = Process::open(parent_pid)?;
    let mut pipe = Pipe::connect(&token, parent_pid)?;
    let target: Target = next(&mut pipe, &parent)?;
    ensure!(
        !target.protected.is_empty()
            && target.protected.len() <= 8
            && target.hidden.len() <= 8
            && target
                .input
                .as_ref()
                .is_none_or(|(path, container)| path.len() <= 2048
                    && !path.contains('\0')
                    && container.as_ref().is_none_or(|id| id.len() <= 64))
            && target
                .protected
                .iter()
                .chain(&target.hidden)
                .all(|id| id.len() <= 256 && !id.contains(char::from(0))),
        "Invalid observation target"
    );
    let (source, access) = open(&target);
    while next::<()>(&mut pipe, &parent).is_ok() {
        pipe.send(&source.sample(access))?;
    }
    Ok(())
}

fn inspect(target: &Target) -> (Source, Access) {
    if ordinary_user() {
        let nodes = topology::inventory();
        let hid = interfaces(&topology::HID);
        let access = physical_access(
            target,
            &nodes,
            &hid,
            &interfaces(&stick_readback::XUSB),
            |path| File::open(path).map(drop),
        );
        let source = Source::open(target, &nodes, &hid).unwrap_or_else(Source::Failed);
        (source, access)
    } else {
        (Source::Failed(Problem::Elevated), Access::Unknown)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ROOT: &str = r"ROOT\HIDCLASS\MS01";
    const DEVICE: &str = r"HID\VID_054C&PID_05C4\physical";
    const VIRTUAL: &str = r"HID\VID_054C&PID_05C4\virtual";

    fn target() -> Target {
        Target {
            kind: GamepadTarget::DualShock4,
            protected: vec![ROOT.into()],
            hidden: vec![DEVICE.into()],
            exempt: Some(false),
            input: None,
        }
    }

    fn node(id: &str, parent: &str) -> Node {
        Node {
            id: id.into(),
            parents: vec![parent.into()],
            gaming: true,
            other_input: false,
            xinput: false,
            known: true,
        }
    }

    #[test]
    fn only_selected_physical_game_interfaces_are_checked() {
        let usb = r"USB\VID_054C&PID_05C4\selected";
        let nodes = [
            node(VIRTUAL, ROOT),
            node(DEVICE, usb),
            Node {
                other_input: true,
                ..node(r"HID\keyboard", usb)
            },
            node(r"HID\VID_054C&PID_05C4\other", "other"),
        ];
        let hid = nodes
            .iter()
            .map(|n| (n.id.clone(), n.id.clone()))
            .collect::<Vec<_>>();
        let mut t = target();
        t.hidden = vec![usb.into(), DEVICE.into()];
        for (error, expected) in [
            (5, Access::Denied),
            (32, Access::Unknown),
            (0, Access::Open),
        ] {
            let mut checked = vec![];
            assert_eq!(
                physical_access(&t, &nodes, &hid, &[], |path| {
                    checked.push(path.to_owned());
                    if error == 0 {
                        Ok(())
                    } else {
                        Err(io::Error::from_raw_os_error(error))
                    }
                }),
                expected
            );
            assert_eq!(checked, [DEVICE]);
        }
        assert_eq!(
            physical_access(&t, &nodes, &[], &[], |_| unreachable!()),
            Access::Unknown
        );
        t.exempt = Some(true);
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| unreachable!()),
            Access::Exempt
        );
        t.exempt = None;
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| unreachable!()),
            Access::Unknown
        );
        t.hidden.clear();
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| unreachable!()),
            Access::Off
        );
    }

    #[test]
    fn auto_hide_off_checks_only_a_resolved_physical_gamepad() {
        let mut t = target();
        t.hidden.clear();
        t.exempt = None;
        t.input = Some((format!("pad-group:{DEVICE}"), None));
        let mut nodes = vec![
            node(DEVICE, r"USB\VID_054C&PID_05C4\selected"),
            node(VIRTUAL, ROOT),
        ];
        let hid = vec![
            (DEVICE.into(), "game".into()),
            (VIRTUAL.into(), "virtual".into()),
        ];
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |path| {
                assert_eq!(path, "game");
                Ok(())
            }),
            Access::OffOpen
        );
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| Err(
                io::Error::from_raw_os_error(5)
            )),
            Access::OffDenied
        );
        nodes.push(node(
            r"HID\VID_054C&PID_05C4\sibling",
            r"USB\VID_054C&PID_05C4\selected",
        ));
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| unreachable!()),
            Access::Off
        );
        t.input = Some((format!("pad-group:{VIRTUAL}"), None));
        assert_eq!(
            physical_access(&t, &nodes, &hid, &[], |_| unreachable!()),
            Access::Off
        );
    }

    #[test]
    fn same_model_and_other_virtual_sessions_do_not_prove_ownership() {
        let mut t = target();
        let mut nodes = vec![node(DEVICE, "USB"), node("another", r"ROOT\HIDCLASS\MS02")];
        assert_eq!(sony_id(&t, &nodes), Err(Problem::Missing));
        nodes.push(node(VIRTUAL, ROOT));
        assert_eq!(sony_id(&t, &nodes), Ok(VIRTUAL));
        nodes.push(node("second", ROOT));
        assert_eq!(sony_id(&t, &nodes), Err(Problem::Ambiguous));
        t.kind = GamepadTarget::DualSense;
        let serial = flexinput_usbip::serial_for(crate::dualsense::KEY);
        let parent = format!(r"USB\VID_054C&PID_0CE6\{serial}");
        assert_eq!(
            sony_id(&t, &[node(VIRTUAL, &parent)]),
            Err(Problem::Missing)
        );
        t.protected = vec![VIRTUAL.into()];
        assert_eq!(sony_id(&t, &[node(VIRTUAL, ROOT)]), Err(Problem::Missing));
        assert_eq!(sony_id(&t, &[node(VIRTUAL, &parent)]), Ok(VIRTUAL));
    }

    fn report(ds: bool) -> [u8; 64] {
        let mut bytes = [0; 64];
        bytes[0] = 1;
        bytes[1..5].fill(128);
        bytes[1] = 255;
        bytes[if ds { 8 } else { 5 }] = 0x28;
        let offset = if ds { 5 } else { 8 };
        bytes[offset..offset + 2].copy_from_slice(&[100, 201]);
        bytes[if ds { 10 } else { 7 }] = if ds { 6 } else { 2 };
        bytes
    }

    #[test]
    fn sony_virtual_usb_reuses_flexinput_pins_and_rejects_other_reports() {
        for ds in [false, true] {
            let mut bytes = report(ds);
            let pad = sony_pad(&bytes, ds).unwrap();
            assert_eq!(pad.buttons, 0x1000);
            assert_eq!((pad.left_trigger, pad.right_trigger), (100, 201));
            assert!(pad.left_x > 32000 && pad.touchpad_click);
            assert_eq!(pad.mic_mute, ds);
            assert!(sony_pad(&bytes[..32], ds).is_none());
            bytes[0] = 0x31;
            assert!(sony_pad(&bytes, ds).is_none());
        }
    }

    #[test]
    fn stale_or_failed_samples_never_retain_a_pressed_button() {
        let latest = Arc::new(Mutex::new((Instant::now(), Err(Problem::Waiting))));
        let source = Source::Sony(latest.clone(), false);
        assert_eq!(source.sample(Access::Off).problem, Some(Problem::Waiting));
        *latest.lock().unwrap() = (Instant::now(), Ok(report(false)));
        assert_eq!(source.sample(Access::Off).pad.unwrap().buttons, 0x1000);
        latest.lock().unwrap().0 -= Duration::from_secs(3);
        let stale = source.sample(Access::Off);
        assert_eq!(stale.problem, Some(Problem::Stale));
        assert!(stale.pad.is_none());
        let failed = Source::Failed(problem(io::Error::from_raw_os_error(5))).sample(Access::Open);
        assert_eq!(
            (failed.problem, failed.pad, failed.access),
            (Some(Problem::Denied), None, Access::Open)
        );
    }

    #[test]
    fn xinput_distinguishes_neutral_mismatch_and_duplicate_slots() {
        let empty = NativeXInput::default();
        let pad = PadState {
            buttons: 0x2000,
            left_y: -5000,
            ..Default::default()
        };
        let slot = NativeXInput {
            buttons: pad.buttons,
            sticks: [0, pad.left_y, 0, 0],
            ..empty
        };
        assert_eq!(compare_xinput(pad, std::iter::empty()), XInput::Empty);
        assert_eq!(
            compare_xinput(PadState::default(), [empty, empty].into_iter()),
            XInput::Idle
        );
        assert_eq!(
            compare_xinput(pad, [empty].into_iter()),
            XInput::Unconfirmed
        );
        assert_eq!(
            compare_xinput(pad, [empty, slot].into_iter()),
            XInput::Match
        );
        assert_eq!(
            compare_xinput(pad, [slot, slot].into_iter()),
            XInput::Multiple
        );
    }

    // Launch just this test in another process. Never call inspect() or open
    // a real device, even when the child is running with elevated permissions.
    #[test]
    fn mock_child() {
        if std::env::var_os("MS_TEST_PROBE").is_none() {
            return;
        }
        serve(|request| {
            assert_eq!(request, &target());
            (
                Source::Sony(
                    Arc::new(Mutex::new((Instant::now(), Ok(report(false))))),
                    false,
                ),
                Access::Denied,
            )
        })
        .unwrap();
    }

    #[test]
    fn private_pipe_round_trip_with_synthetic_child() {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command
            .args(["--exact", "visibility::probe::tests::mock_child"])
            .env("MS_TEST_PROBE", "1");
        let mut observer = Observer::launch(command, &target()).unwrap();
        for _ in 0..2 {
            let sample = observer.sample().unwrap();
            assert_eq!(sample.access, Access::Denied);
            assert_eq!(sample.pad.unwrap().buttons, 0x1000);
            assert_eq!(sample.problem, None);
        }
    }
}
