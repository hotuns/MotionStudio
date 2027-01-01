//! Read-only device-tree selection. Reuse FlexInput's CfgMgr32 helpers; do not
//! infer physical identity from a controller's name or VID/PID.
use super::policy::{contains, push_unique, valid_physical_id, virtual_id};
use crate::sdl::is_gameinput_path;
use anyhow::{bail, ensure, Context, Result};
use flexinput_devices::devnode;
use uuid::Uuid;
use windows_sys::{
    core::GUID,
    Win32::Devices::Properties::{DEVPKEY_Device_CompatibleIds, DEVPKEY_Device_HardwareIds},
};

#[derive(Clone, Debug)]
pub(super) struct Node {
    pub id: String,
    pub parents: Vec<String>,
    pub gaming: bool,
    pub other_input: bool,
    pub xinput: bool,
    pub known: bool,
}

fn has_xinput_tag(id: &str) -> bool {
    id.to_ascii_uppercase().contains("&IG_")
}

// Match the Windows PnP equivalent of FlexInput's steam_controller::is_slot.
// A model match alone never authorizes hiding a collection.
fn steam_product(id: &str) -> Option<u16> {
    let upper = id.to_ascii_uppercase();
    let model = upper.strip_prefix("HID\\")?.split('\\').next()?;
    let pid = model.strip_prefix("VID_28DE&PID_")
        .or_else(|| model.split_once("_VID&000228DE_PID&").map(|(_, tail)| tail))?;
    let pid = u16::from_str_radix(pid.split(['&', '_']).next()?, 16).ok()?;
    flexinput_devices::steam_haptics::is_steam_controller(Some(0x28de), Some(pid)).then_some(pid)
}

fn puck_interface(id: &str) -> Option<u8> {
    let upper = id.to_ascii_uppercase();
    let part = upper.split('\\').nth(1)?.split('&').find_map(|s| s.strip_prefix("MI_"))?;
    u8::from_str_radix(part, 16).ok().filter(|n| (2..=5).contains(n))
}

pub fn steam_label(id: &str) -> String {
    match puck_interface(id).filter(|_| matches!(steam_product(id), Some(0x1304 | 0x1305))) {
        Some(mi) => format!("Steam Controller 2 · Puck MI_{mi:02}"),
        None => "Steam Controller 2".to_owned(),
    }
}

pub fn steam_slot(id: &str, identifiers: &str) -> bool {
    let Some(pid) = steam_product(id) else { return false };
    if matches!(pid, 0x1304 | 0x1305) && puck_interface(id).is_none() {
        return false;
    }
    let ids = identifiers.to_ascii_uppercase();
    !["SYSTEM_KEYBOARD", "SYSTEM_MOUSE", "UP:0001_U:0002", "UP:0001_U:0006"]
        .iter().any(|role| ids.contains(role))
        && ids.split_whitespace().any(|s| s.strip_prefix("HID_DEVICE_UP:FF")
            .and_then(|s| s.strip_suffix("_U:0001"))
            .is_some_and(|page| page.len() == 2 && page.bytes().all(|b| b.is_ascii_hexdigit())))
}

fn hid_roles(id: &str, hardware: &[String], compatible: &[String]) -> (bool, bool, bool) {
    // HID usage and system-role IDs commonly live in HardwareIds; an empty
    // CompatibleIds list is normal for a physical HID collection.
    let identifiers = hardware
        .iter()
        .chain(compatible)
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_uppercase();
    let gaming_usage = [
        "HID_DEVICE_SYSTEM_GAME",
        "HID_DEVICE_SYSTEM_JOYSTICK",
        "HID_DEVICE_UP:0001_U:0004",
        "HID_DEVICE_UP:0001_U:0005",
    ]
    .iter()
    .any(|role| identifiers.contains(role));
    let other_input = [
        "HID_DEVICE_SYSTEM_KEYBOARD",
        "HID_DEVICE_SYSTEM_MOUSE",
        "HID_DEVICE_UP:0001_U:0002",
        "HID_DEVICE_UP:0001_U:0006",
    ]
    .iter()
    .any(|role| identifiers.contains(role));
    let gaming = gaming_usage || (!other_input && has_xinput_tag(id)) || steam_slot(id, &identifiers);
    let known = gaming || other_input || identifiers.contains("HID_DEVICE_UP:");
    (gaming, other_input, known)
}
impl Node {
    pub(super) fn is_virtual(&self) -> bool {
        virtual_id(&self.id) || self.parents.iter().any(|p| virtual_id(p))
    }
    fn family(&self) -> Option<&str> {
        let chain: Vec<_> = std::iter::once(&self.id).chain(&self.parents).collect();
        if chain
            .iter()
            .any(|p| p.to_ascii_uppercase().starts_with("BTH"))
        {
            return chain
                .into_iter()
                .find(|p| {
                    let up = p.to_ascii_uppercase();
                    up.starts_with("BTHENUM\\DEV_")
                        || up.starts_with("BTHLE\\DEV_")
                        || up.starts_with("BTHLEDEVICE\\")
                })
                .map(String::as_str);
        }
        chain
            .into_iter()
            .find(|p| {
                let up = p.to_ascii_uppercase();
                up.starts_with("USB\\VID_") && !up.contains("&MI_") && !up.contains("&IG_")
            })
            .map(String::as_str)
    }
    fn usb_family(&self) -> Option<&str> {
        self.family()
            .filter(|id| id.to_ascii_uppercase().starts_with(r"USB\VID_"))
    }
    fn belongs_to_usb(&self, receiver: &str) -> bool {
        self.usb_family()
            .is_some_and(|id| id.eq_ignore_ascii_case(receiver))
    }
    fn is_xinput_game(&self) -> bool {
        self.xinput || (self.gaming && has_xinput_tag(&self.id))
    }
    pub(super) fn is_below(&self, id: &str) -> bool {
        self.id.eq_ignore_ascii_case(id) || contains(&self.parents, id)
    }
}

// GUID_DEVINTERFACE_HID, not the HID setup class GUID.
pub(super) const HID: GUID = GUID::from_u128(0x4d1e55b2_f16f_11cf_88cb_001111000030);
pub(super) fn inventory() -> Vec<Node> {
    let mut result = Vec::new();
    for path in devnode::interface_list(&HID) {
        let Some(id) = devnode::interface_instance_id(&path) else {
            continue;
        };
        if result.iter().any(|n: &Node| n.id.eq_ignore_ascii_case(&id)) {
            continue;
        }
        let Some(inst) = devnode::locate(&id) else {
            continue;
        };
        let hardware = devnode::strings_property(inst, &DEVPKEY_Device_HardwareIds);
        let compatible = devnode::strings_property(inst, &DEVPKEY_Device_CompatibleIds);
        let (gaming, other_input, known) = hid_roles(&id, &hardware, &compatible);
        result.push(Node {
            parents: devnode::ancestors(&id, 16),
            id,
            gaming,
            other_input,
            xinput: false,
            known,
        });
    }
    for device in devnode::xinput_devnodes() {
        if let Some(node) = result
            .iter_mut()
            .find(|n| n.id.eq_ignore_ascii_case(&device.instance_id))
        {
            node.xinput = true;
            node.gaming = true;
        } else {
            result.push(Node {
                parents: devnode::ancestors(&device.instance_id, 16),
                id: device.instance_id,
                gaming: true,
                other_input: false,
                xinput: true,
                known: true,
            });
        }
    }
    result
}

const GAMEINPUT_UNRESOLVED: &str =
    "无法确认此 GameInput 接口对应的 Windows 实体手柄。请改选 HID/接管接口，或停止后关闭自动隐藏";
const GAMEINPUT_AMBIGUOUS: &str =
    "此 GameInput 接口无法唯一定位到一个实体手柄或 USB 接收器。请改选 HID/接管接口，或手动管理隐藏";

const STALE: &str = "隐藏目标已断开或发生变化，请重新选择实体手柄。";
#[derive(Debug)]
struct Disconnected;
impl std::fmt::Display for Disconnected {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { f.write_str(STALE) }
}
impl std::error::Error for Disconnected {}

fn container_guid(id: &str) -> Option<Uuid> {
    Uuid::parse_str(id).ok().filter(|id| !id.is_nil() && id.as_u128() != 0x00000000_0000_0000_ffff_ffffffffffff)
}

fn game_nodes<'a>(all: &'a [Node], in_container: impl Fn(&str) -> bool) -> Vec<&'a Node> {
    all.iter().filter(|node| node.gaming && (in_container(&node.id)
        || node.usb_family().is_some_and(&in_container))).collect()
}

// Resolve the input and the plan from the same inventory, even when the automatic
// plan is ambiguous. The editor still needs the related interfaces in that case.
pub(super) fn resolve<'a>(path: &str, container: Option<&str>, all: &'a [Node]) -> Result<(&'a Node, Result<Vec<String>>)> {
    if is_gameinput_path(path) {
        let container = container.and_then(container_guid).context(GAMEINPUT_UNRESOLVED)?.to_bytes_le();
        let matches = |id: &str| devnode::container_of_instance(id) == Some(container);
        let candidates = game_nodes(all, matches);
        let first = *candidates.first().context(GAMEINPUT_UNRESOLVED)?;
        ensure!(candidates.iter().all(|n| related(first, n) && !n.is_virtual()), GAMEINPUT_AMBIGUOUS);
        return Ok((first, plan_candidates(all, &candidates, matches).and_then(|p| p.context(STALE))));
    }
    let manual = path.strip_prefix("pad-group:");
    let id = match manual {
        Some(id) => id.to_owned(),
        None => {
            ensure!(path.len() <= 2048 && !path.contains('\0') && path.starts_with(r"\\?\"),
                "所选接口没有可定位的 Windows 设备路径；请选择 HID/接管接口，或停止后关闭自动隐藏");
            devnode::interface_instance_id(path).context(Disconnected)?
        }
    };
    let node = all.iter().find(|n| n.id.eq_ignore_ascii_case(&id)).context(Disconnected)?;
    ensure!(!node.is_virtual() && !node.other_input && node.known && valid_physical_id(&node.id)
        && (manual.is_none() || node.gaming), STALE);
    Ok((node, plan(&id, all).and_then(|p| p.context(STALE))))
}

fn related(anchor: &Node, node: &Node) -> bool {
    if steam_product(&anchor.id).is_some() || steam_product(&node.id).is_some() {
        return anchor.id.eq_ignore_ascii_case(&node.id);
    }
    anchor.id.eq_ignore_ascii_case(&node.id) || anchor.family().zip(node.family())
        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b))
}

fn selectable(anchor: &Node, node: &Node, all: &[Node]) -> bool {
    related(anchor, node) && node.gaming && !node.is_virtual() && !node.other_input
        && node.known && valid_physical_id(&node.id)
        && all.iter().filter(|n| n.is_below(&node.id)).all(|n| {
            !n.other_input && n.known && !n.is_virtual()
                && (n.id.eq_ignore_ascii_case(&node.id) || n.gaming)
        })
        && all.iter().filter(|n| n.is_below(&node.id) && n.gaming && !n.xinput).count() <= 1
        && all.iter().filter(|n| n.is_below(&node.id) && n.xinput).count() <= 1
}

fn explicit(anchor: &Node, all: &[Node], ids: &[String]) -> Result<Vec<String>> {
    ensure!(!ids.is_empty() && ids.len() <= 8, STALE);
    let mut targets = Vec::new();
    for id in ids {
        let node = all.iter().find(|n| n.id.eq_ignore_ascii_case(id)).context(STALE)?;
        ensure!(selectable(anchor, node, all), STALE);
        push_unique(&mut targets, node.id.clone());
    }
    Ok(targets)
}

pub(super) fn selected(path: &str, container: Option<&str>, ids: &[String]) -> Result<Option<Vec<String>>> {
    if !is_gameinput_path(path) && !path.starts_with("pad-group:") && !path.starts_with(r"\\?\") {
        bail!("所选接口没有可定位的 Windows 设备路径；请选择 HID/接管接口，或停止后关闭自动隐藏");
    }
    if is_gameinput_path(path) && container.and_then(container_guid).is_none() { bail!(GAMEINPUT_UNRESOLVED); }
    let all = inventory();
    let (anchor, auto) = match resolve(path, container, &all) {
        Ok(resolved) => resolved,
        Err(e) if e.is::<Disconnected>() && ids.is_empty() && !path.starts_with("pad-group:") => return Ok(None),
        Err(e) => return Err(e),
    };
    if ids.is_empty() { auto.map(Some) } else { explicit(anchor, &all, ids).map(Some) }
}

#[derive(serde::Serialize)]
pub struct InterfacePreview {
    pub interfaces: Vec<InterfaceInfo>,
    pub ambiguous: bool,
    pub stale: bool,
}
#[derive(serde::Serialize)]
pub struct InterfaceInfo {
    id: String,
    kind: &'static str,
    source: bool,
    selectable: bool,
    planned: bool,
    parent: Option<String>,
}

fn preview_for(anchor: &Node, all: &[Node], auto: Result<Vec<String>>, ids: &[String]) -> InterfacePreview {
    let ambiguous = auto.is_err();
    let chosen = if ids.is_empty() { auto } else { explicit(anchor, all, ids) };
    let stale = !ids.is_empty() && chosen.is_err();
    let targets = chosen.unwrap_or_default();
    let mut interfaces = all.iter().filter(|n| related(anchor,n) && !n.is_virtual()).map(|n| {
        InterfaceInfo {
            id: n.id.clone(),
            kind: if n.other_input { "peripheral" } else if n.xinput { "xusb" }
                else if n.gaming { "game" } else if n.known { "hid" } else { "unknown" },
            source: n.id == anchor.id,
            selectable: selectable(anchor, n, all),
            planned: contains(&targets, &n.id),
            parent: n.parents.iter().find(|id| all.iter().any(|other| other.xinput && other.id.eq_ignore_ascii_case(id) && other.id!=n.id)).cloned(),
        }
    }).collect::<Vec<_>>();
    interfaces.sort_by_key(|n| (!n.source, n.id.clone()));
    InterfacePreview { interfaces, ambiguous, stale }
}

pub fn preview(path: &str, container: Option<&str>, ids: &[String]) -> Result<InterfacePreview> {
    let all = inventory();
    let (anchor, auto) = resolve(path, container, &all)?;
    Ok(preview_for(anchor, &all, auto, ids))
}

#[cfg(test)]
fn plan_gameinput(all: &[Node], in_container: impl Fn(&str) -> bool) -> Result<Option<Vec<String>>> {
    let candidates = game_nodes(all, &in_container);
    plan_candidates(all, &candidates, in_container)
}

fn plan_candidates(all: &[Node], candidates: &[&Node], in_container: impl Fn(&str) -> bool) -> Result<Option<Vec<String>>> {
    let first = candidates.first().context(GAMEINPUT_UNRESOLVED)?;
    ensure!(
        candidates.iter().all(|node| !node.is_virtual()),
        "虚拟手柄不能作为自动隐藏目标"
    );
    if let Some(receiver) = first.usb_family() {
        ensure!(
            candidates.iter().all(|node| node.belongs_to_usb(receiver)),
            GAMEINPUT_AMBIGUOUS
        );
        if all
            .iter()
            .any(|node| node.is_xinput_game() && node.belongs_to_usb(receiver))
        {
            return Ok(Some(plan_usb_receiver(receiver, all)?));
        }
    }
    let [target] = candidates else {
        bail!(GAMEINPUT_AMBIGUOUS);
    };
    let targets = plan(&target.id, all)?;
    ensure!(
        targets.iter().flatten().all(|id| in_container(id)),
        GAMEINPUT_AMBIGUOUS
    );
    Ok(targets)
}

fn plan_usb_receiver(receiver: &str, all: &[Node]) -> Result<Vec<String>> {
    ensure!(valid_physical_id(receiver), "实体手柄关联不明确，未自动隐藏");
    let family: Vec<_> = all.iter().filter(|n| n.belongs_to_usb(receiver)).collect();
    ensure!(family.iter().filter(|n| n.xinput).count() <= 1 &&
        family.iter().filter(|n| n.gaming && !n.xinput).count() <= 1,
        "同一接收器存在多个游戏接口，无法安全地自动隐藏整个设备");
    let mut targets = Vec::new();
    for node in family.iter().filter(|n| n.gaming || n.xinput) {
        ensure!(!node.is_virtual() && !node.other_input && valid_physical_id(&node.id),
            "实体手柄关联不明确，未自动隐藏");
        if node.xinput {
            ensure!(family.iter().filter(|n| n.is_below(&node.id)).all(|n| !n.other_input && n.known),
                "接收器共享键鼠或未知接口，自动隐藏 USB 基础节点可能影响其他输入；请手动配置隐藏规则");
        }
        push_unique(&mut targets, node.id.clone());
    }
    ensure!(!targets.is_empty(), "该接口没有可确认的实体游戏手柄关联");
    Ok(targets)
}

// A representative gaming node identifies the group. Both processes resolve
// the current topology independently, even with explicit interface choices.
pub fn controller_groups() -> Vec<(String, String)> {
    use windows_sys::Win32::Devices::Properties::{DEVPKEY_Device_BusReportedDeviceDesc, DEVPKEY_Device_FriendlyName, DEVPKEY_Device_DeviceDesc};
    let mut all = inventory();
    all.sort_by_key(|n| (!n.xinput, n.id.clone()));
    let mut seen = std::collections::BTreeSet::new();
    let mut groups = Vec::new();
    for n in all.iter().filter(|n| n.gaming && !n.other_input && !n.is_virtual()) {
        if steam_product(&n.id).is_some() {
            groups.push((n.id.clone(), steam_label(&n.id)));
            continue;
        }
        let base = n.family().unwrap_or(&n.id);
        if seen.contains(base) || !matches!(plan(&n.id, &all), Ok(Some(_))) { continue; }
        let label = [base, &n.id].into_iter().filter_map(devnode::locate).find_map(|inst| {
            [&DEVPKEY_Device_BusReportedDeviceDesc, &DEVPKEY_Device_FriendlyName, &DEVPKEY_Device_DeviceDesc]
                .into_iter().find_map(|key| devnode::strings_property(inst, key).into_iter().find(|v| !v.is_empty()))
        }).unwrap_or_else(|| base.to_string());
        seen.insert(base.to_string());
        groups.push((n.id.clone(), label));
    }
    groups
}

fn plan(id: &str, all: &[Node]) -> Result<Option<Vec<String>>> {
    let Some(selected) = all.iter().find(|n| n.id.eq_ignore_ascii_case(id)) else {
        return Ok(None);
    };
    ensure!(!selected.is_virtual(), "虚拟手柄不能作为自动隐藏目标");
    ensure!(
        valid_physical_id(&selected.id),
        "该设备实例不支持自动隐藏，请选择可定位的实体 HID/XInput 接口"
    );
    ensure!(
        !selected.other_input && selected.known,
        "该接口不是可确认的实体手柄接口，不能自动隐藏键盘或鼠标"
    );
    // Puck slots share one USB parent. The selected HID path identifies
    // exactly one slot, never include the receiver or sibling collections.
    if selected.gaming && steam_product(&selected.id).is_some() {
        return Ok(Some(vec![selected.id.clone()]));
    }
    if let Some(receiver) = selected.usb_family().filter(|_| selected.is_xinput_game()) {
        return Ok(Some(plan_usb_receiver(receiver, all)?));
    }
    let family: Vec<_> = all
        .iter()
        .filter(|n| {
            !n.is_virtual()
                && selected
                    .family()
                    .is_some_and(|base| n.family().is_some_and(|b| b.eq_ignore_ascii_case(base)))
        })
        .collect();
    let xinput: Vec<_> = family.iter().copied().filter(|n| n.xinput).collect();
    ensure!(
        xinput.len() <= 1,
        "同一接收器存在多个 XInput 手柄，无法可靠确定伴随接口；请使用更明确的接口或手动隐藏"
    );
    let gamepads: Vec<_> = family
        .iter()
        .copied()
        .filter(|n| n.gaming && !n.xinput)
        .collect();
    ensure!(
        selected.gaming || !gamepads.is_empty() || !xinput.is_empty(),
        "该接口没有可确认的实体游戏手柄关联"
    );
    if gamepads.len() > 1 {
        bail!("同一接收器存在多个游戏接口，无法安全地自动隐藏整个设备");
    }
    let mut paths = vec![selected.id.clone()];
    for node in family.iter().filter(|n| n.gaming || n.xinput) {
        ensure!(!node.other_input, "该接口不是可确认的实体手柄接口，不能自动隐藏键盘或鼠标");
        push_unique(&mut paths, node.id.clone());
    }
    if let Some(base) = selected.usb_family() {
        if let Some(xusb) = xinput.first() {
            // XInput bypasses the HID child and opens its XUSB interface. On a
            // composite pad that interface is its own USB function (e.g. MI_00),
            // not the common USB parent that also owns keyboard/mouse siblings.
            let function = xusb.id.to_ascii_uppercase().starts_with("USB\\")
                && !xusb.id.eq_ignore_ascii_case(base);
            let target = if function { xusb.id.as_str() } else { base };
            ensure!(family.iter().filter(|n| n.is_below(target)).all(|n| !n.other_input && n.known), "接收器共享键鼠或未知接口，自动隐藏 USB 基础节点可能影响其他输入；请手动配置隐藏规则");
            push_unique(&mut paths, target.to_string());
        }
    }
    ensure!(
        paths.len() <= 8 && paths.iter().all(|p| valid_physical_id(p)),
        "实体手柄关联不明确，未自动隐藏"
    );
    Ok(Some(paths))
}

pub(super) fn virtual_ids(nodes: &[Node]) -> Vec<String> {
    nodes
        .iter()
        .filter(|n| n.is_virtual())
        .map(|n| n.id.clone())
        .collect()
}
pub(super) fn verify(
    nodes: &[Node],
    hidden: &[String],
    protected: &[String],
    baseline: &[String],
    expect_gamepad: bool,
    require_present: bool,
) -> Result<()> {
    let owned: Vec<_> = nodes
        .iter()
        .filter(|n| {
            n.is_virtual()
                && if protected.is_empty() {
                    !contains(baseline, &n.id)
                } else {
                    protected.iter().any(|p| n.is_below(p))
                }
        })
        .collect();
    if require_present {
        ensure!(
            protected
                .iter()
                .all(|p| owned.iter().any(|n| n.is_below(p))),
            "虚拟输出设备尚未就绪，已暂停输出"
        );
        ensure!(
            !expect_gamepad || owned.iter().any(|n| n.gaming || n.xinput),
            "未能确认虚拟手柄已枚举，已暂停输出"
        );
    }
    for node in owned {
        ensure!(
            !contains(hidden, &node.id) && !node.parents.iter().any(|p| contains(hidden, p)),
            "虚拟输出手柄被现有 HidHide 规则隐藏，请在官方工具恢复该虚拟设备可见后重试"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn node(id: &str, parents: &[&str], gaming: bool, xinput: bool, keyboard: bool) -> Node {
        Node {
            id: id.into(),
            parents: parents.iter().map(|s| s.to_string()).collect(),
            gaming,
            xinput,
            other_input: keyboard,
            known: true,
        }
    }
    #[test]
    fn steam_vendor_collections_are_individually_hideable() {
        let usage = "HID_DEVICE_UP:FF00_U:0001";
        let wired = r"HID\VID_28DE&PID_1302&MI_02\A";
        assert_eq!(hid_roles(wired, &[usage.into()], &[]), (true, false, true));
        assert!(steam_slot(r"HID\{GUID}_VID&000228DE_PID&1303\B", usage));
        assert!(!steam_slot(wired, "HID_DEVICE_UP:FF00_U:0002"));
        assert!(!steam_slot(wired, &format!("{usage} HID_DEVICE_SYSTEM_KEYBOARD")));
        assert!(!steam_slot(r"HID\VID_28DE&PID_1205\X", usage));
        assert!(!steam_slot(r"HID\VID_28DE&PID_1305&MI_01\X", usage));
        let base = r"USB\VID_28DE&PID_1304\PUCK";
        let nodes = ["02", "03"].map(|slot| {
            let id = format!(r"HID\VID_28DE&PID_1304&MI_{slot}\PAD");
            node(&id, &[base], hid_roles(&id, &[], &[usage.into()]).0, false, false)
        });
        assert!(explicit(&nodes[0], &nodes, &[nodes[1].id.clone()]).is_err());
        assert_ne!(steam_label(&nodes[0].id), steam_label(&nodes[1].id));
        for n in &nodes {
            assert!(n.gaming);
            assert_eq!(plan(&n.id, &nodes).unwrap(), Some(vec![n.id.clone()]));
        }
    }

    #[test]
    fn gameinput_selects_the_usb_receiver_by_its_container_or_its_game_node() {
        let base = r"USB\VID_4131&PID_3519\ONE";
        let xusb = r"USB\VID_4131&PID_3519&MI_00\XUSB";
        let hid = r"HID\VID_4131&PID_3519&IG_00\GAME";
        let keyboard = r"HID\VID_4131&PID_3519&MI_01\KEYBOARD";
        let all = [
            node(hid, &[xusb, base], true, false, false),
            node(xusb, &[base], true, true, false),
            node(keyboard, &[base], false, false, true),
            node(r"USB\VID_4131&PID_3519\TWO", &[], true, true, false),
            node(
                r"USB\VID_4131&PID_3519\VIRTUAL",
                &[r"ROOT\VIGEMBUS\0"],
                true,
                true,
                false,
            ),
        ];
        for member in [base, xusb, hid] {
            let result = plan_gameinput(&all, |id| id == member);
            assert_eq!(result.unwrap().unwrap(), [hid, xusb]);
        }
    }
    #[test]
    fn xinput_usb_selection_rejects_multiple_pads_on_one_receiver() {
        let base = r"USB\VID_4131&PID_3519\RECEIVER";
        let xusb = r"USB\VID_4131&PID_3519&MI_00\XUSB";
        let hid_function = r"USB\VID_4131&PID_3519&MI_01\HID";
        let hid = r"HID\VID_4131&PID_3519&MI_01\GAME";
        let peripherals = r"USB\VID_4131&PID_3519&MI_02\PERIPHERALS";
        let keyboard = r"HID\VID_4131&PID_3519&MI_02&COL01\KEYBOARD";
        let mouse = r"HID\VID_4131&PID_3519&MI_02&COL02\MOUSE";
        let gyro = r"HID\VID_4131&PID_3519&MI_03\GYRO";
        let second_xusb = r"USB\VID_4131&PID_3519&MI_04\SECOND_XUSB";
        let all = [
            node(hid, &[hid_function, base], true, false, false),
            node(xusb, &[base], true, true, false),
            node(keyboard, &[peripherals, base], false, false, true),
            node(mouse, &[peripherals, base], false, false, true),
            node(gyro, &[base], false, false, false),
            node(second_xusb, &[base], true, true, false),
        ];
        assert!(plan_gameinput(&all, |id| id == xusb).is_err());
        assert!(plan(xusb, &all).is_err());
        assert_eq!(plan(xusb, &all[..5]).unwrap().unwrap(), [hid, xusb]);
    }
    #[test]
    fn shared_receiver_needs_an_explicit_selection_even_from_a_sensor_path() {
        let base = r"USB\VID_4131&PID_3519\RX";
        let xusb = r"USB\VID_4131&PID_3519&MI_00\XUSB";
        let pad = r"HID\VID_4131&PID_3519&MI_01\ONE";
        let gyro = r"HID\VID_4131&PID_3519&MI_02\GYRO";
        let other = r"HID\VID_4131&PID_3519&MI_03\TWO";
        let mut all = vec![
            node(xusb, &[base], true, true, false),
            node(pad, &[base], true, false, false),
            node(gyro, &[base], false, false, false),
            node(other, &[base], true, false, false),
            node(r"HID\KEY\A", &[base], false, false, true),
            node(r"HID\UNKNOWN\B", &[base], false, false, false),
            node(r"HID\PAD\C", &[r"USB\VID_4131&PID_3519\OTHER"], true, false, false),
            node(r"HID\PAD\D", &[base, r"ROOT\VIGEMBUS\0"], true, false, false),
        ];
        all[5].known = false;
        assert!(plan_gameinput(&all, |id| id == base).is_err());
        for anchor in &all[..4] {
            let auto = plan(&anchor.id, &all).map(Option::unwrap);
            assert!(auto.is_err());
            let ids = [pad.to_owned(), xusb.to_owned()];
            assert_eq!(explicit(anchor, &all, &ids).unwrap(), ids);
            let preview = preview_for(anchor, &all, auto, &ids);
            assert!(preview.ambiguous && !preview.stale);
            assert_eq!(preview.interfaces.iter().filter(|i| i.planned).count(), 2);
            for invalid in &all[4..] {
                assert!(explicit(anchor, &all, std::slice::from_ref(&invalid.id)).is_err());
            }
        }
        let stale = preview_for(&all[0], &all[..3], Ok(vec![pad.into()]), &[other.into()]);
        assert!(stale.stale && stale.interfaces.iter().all(|i| !i.planned));
        all[4].parents.insert(0, xusb.into());
        assert!(explicit(&all[1], &all, &[xusb.into()]).is_err());
    }
    #[test]
    fn gameinput_refuses_virtual_devices_and_multiple_physical_receivers() {
        let xusb = r"USB\VID_4131&PID_3519\ONE";
        let hid = r"HID\VID_4131&PID_3519&IG_00\GAME";
        let virtual_pad = r"USB\VID_4131&PID_3519\VIRTUAL";
        let all = [
            node(xusb, &[], true, true, false),
            node(hid, &[xusb], true, false, false),
            node(r"USB\VID_4131&PID_3519\TWO", &[], true, true, false),
            node(virtual_pad, &[r"ROOT\VIGEMBUS\0"], true, true, false),
        ];
        let error = |ids: &[&str]| {
            plan_gameinput(&all, |id| ids.contains(&id))
                .unwrap_err()
                .to_string()
        };
        assert_eq!(error(&[]), GAMEINPUT_UNRESOLVED);
        assert_eq!(error(&[virtual_pad]), "虚拟手柄不能作为自动隐藏目标");
        assert_eq!(error(&[hid, &all[2].id]), GAMEINPUT_AMBIGUOUS);
        assert_eq!(
            plan_gameinput(&all, |id| id == hid).unwrap().unwrap(),
            [xusb, hid]
        );
    }
    #[test]
    fn gameinput_preserves_exact_hid_hiding_for_an_ordinary_usb_gamepad() {
        let base = r"USB\VID_1234&PID_5678\PAD";
        let gamepad = r"HID\VID_1234&PID_5678&MI_00\GAME";
        let keyboard = r"HID\VID_1234&PID_5678&MI_01\KEYBOARD";
        let all = [
            node(gamepad, &[base], true, false, false),
            node(keyboard, &[base], false, false, true),
        ];
        assert_eq!(
            plan_gameinput(&all, |id| id == gamepad).unwrap().unwrap(),
            [gamepad]
        );
    }
    #[test]
    fn opaque_gameinput_paths_require_a_real_container() {
        let path = "0123456789ABCDEF".repeat(4);
        for container in [
            None,
            Some("unavailable"),
            Some("00000000-0000-0000-0000-000000000000"),
            Some("{00000000-0000-0000-FFFF-FFFFFFFFFFFF}"),
        ] {
            assert_eq!(
                selected(&path, container, &[]).unwrap_err().to_string(),
                GAMEINPUT_UNRESOLVED
            );
        }
        assert!(selected("XInput#0", None, &[]).is_err());
    }
    #[test]
    fn hid_roles_are_read_from_hardware_ids_even_when_compatible_ids_are_empty() {
        for (property, expected) in [
            ("HID_DEVICE_UP:FFA0_U:0001", (false, false, true)),
            ("HID_DEVICE_SYSTEM_GAME", (true, false, true)),
            ("HID_DEVICE_UP:0001_U:0005", (true, false, true)),
            ("HID_DEVICE_UP:0001_U:0006", (false, true, true)),
            ("HID_DEVICE_SYSTEM_MOUSE", (false, true, true)),
        ] {
            assert_eq!(hid_roles("HID\\PAD", &[property.into()], &[]), expected);
            assert_eq!(hid_roles("HID\\PAD", &[], &[property.into()]), expected);
        }
        assert_eq!(hid_roles("HID\\UNKNOWN", &[], &[]), (false, false, false));
        assert_eq!(
            hid_roles(r"HID\VID_4131&PID_3519&IG_00\GAME", &[], &[]),
            (true, false, true)
        );
        assert_eq!(
            hid_roles(
                r"HID\VID_4131&PID_3519&IG_00&COL02\KEYBOARD",
                &["HID_DEVICE_SYSTEM_KEYBOARD".into()],
                &[]
            ),
            (false, true, true)
        );
    }
    #[test]
    fn composite_xusb_function_is_hidden_without_its_keyboard_mouse_siblings() {
        let base = r"USB\VID_37D7&PID_2502\FLYDIGI_APEX_6";
        let xusb = r"USB\VID_37D7&PID_2502&MI_00\XUSB";
        let root = r"ROOT\ACPI_HAL\0000";
        let mut all = vec![
            node(
                r"HID\VID_37D7&PID_2502&MI_02\GYRO",
                &[base, root],
                false,
                false,
                false,
            ),
            node(
                r"HID\VID_37D7&PID_2502&IG_00\GAME",
                &[xusb, base, root],
                true,
                false,
                false,
            ),
            node(xusb, &[base, root], true, true, false),
            node(
                r"HID\VID_37D7&PID_2502&MI_01&COL01\KEYBOARD",
                &[base, root],
                false,
                false,
                true,
            ),
            node(
                r"HID\VID_37D7&PID_2502&MI_01&COL02\MOUSE",
                &[base, root],
                false,
                false,
                true,
            ),
            node(
                r"HID\VID_37D7&PID_2502&MI_03\UNKNOWN",
                &[base, root],
                false,
                false,
                false,
            ),
        ];
        all[5].known = false;
        let targets = plan(&all[0].id, &all).unwrap().unwrap();
        assert_eq!(
            targets,
            [all[0].id.clone(), all[1].id.clone(), all[2].id.clone()]
        );
        assert!(!contains(&targets, base));
        let preview = preview_for(&all[0], &all, Ok(targets.clone()), &[]);
        for port in &preview.interfaces {
            assert_eq!(port.planned, contains(&targets, &port.id));
            assert_eq!(port.selectable, port.id == xusb || port.id == all[1].id);
            if port.id == all[1].id { assert_eq!(port.parent.as_deref(), Some(xusb)); }
        }
        for sibling in &all[3..] {
            assert!(!contains(&targets, &sibling.id));
        }
    }
    #[test]
    fn keyboard_or_unknown_children_of_the_xusb_function_are_still_rejected() {
        let base = r"USB\VID_1234&PID_5678\RECEIVER";
        let xusb = r"USB\VID_1234&PID_5678&MI_00\XUSB";
        let mut all = vec![
            node(r"HID\VID_1234&PID_5678\PAD", &[base], true, false, false),
            node(xusb, &[base], true, true, false),
            node(
                r"HID\VID_1234&PID_5678\SHARED",
                &[xusb, base],
                false,
                false,
                true,
            ),
        ];
        assert!(plan(&all[0].id, &all).is_err());
        all[2].other_input = false;
        all[2].known = false;
        assert!(plan(&all[0].id, &all).is_err());
    }
    #[test]
    fn physical_usb_ancestry_can_reach_the_acpi_computer_root() {
        let base = r"USB\VID_37D7&PID_2502\FLYDIGI_APEX_6";
        let hardware = [
            r"USB\ROOT_HUB30\HOST",
            r"PCI\VEN_8086&DEV_7A60\CONTROLLER",
            r"ACPI\PNP0A08\0",
            r"ACPI_HAL\PNP0C08\0",
            r"ROOT\ACPI_HAL\0000",
            r"HTREE\ROOT\0",
        ];
        let mut parents = vec![base];
        parents.extend(hardware);
        let mut virtual_parents = vec![r"ROOT\VIGEMBUS\0000"];
        virtual_parents.extend(hardware);
        let all = vec![
            node(
                r"HID\VID_37D7&PID_2502&MI_02\GYRO",
                &parents,
                false,
                false,
                false,
            ),
            node(
                r"HID\VID_37D7&PID_2502&IG_00\GAME",
                &parents,
                true,
                false,
                false,
            ),
            node(base, &hardware, true, true, false),
            node(
                r"HID\VID_37D7&PID_2502\VIRTUAL",
                &virtual_parents,
                true,
                false,
                false,
            ),
        ];
        let targets = plan(&all[0].id, &all).unwrap().unwrap();
        assert_eq!(targets.len(), 3);
        assert!(contains(&targets, base));
        assert_eq!(virtual_ids(&all), [all[3].id.clone()]);
        assert!(plan(&all[3].id, &all).is_err());
        // A physical target hidden by this lease must not be mistaken for a
        // hidden virtual output just because it has the same computer root.
        assert!(verify(&all, &targets, &[], &[], true, true).is_ok());
    }
    #[test]
    fn hides_physical_hid_and_xusb_but_never_a_same_vid_virtual_pad() {
        let base = r"USB\VID_37D7&PID_2502\ONE";
        let all = vec![
            node(r"HID\VID_37D7&PID_2502\GYRO", &[base], false, false, false),
            node(
                r"HID\VID_37D7&PID_2502&IG_00\GAME",
                &[base],
                true,
                false,
                false,
            ),
            node(base, &[base], true, true, false),
            node(
                r"HID\VID_37D7&PID_2502\VIRTUAL",
                &[r"ROOT\VIGEMBUS\001"],
                true,
                false,
                false,
            ),
        ];
        let plan = plan(&all[0].id, &all).unwrap().unwrap();
        assert_eq!(plan.len(), 3);
        assert!(!contains(&plan, &all[3].id));
        assert!(self::plan(&all[3].id, &all).is_err());
    }
    #[test]
    fn shared_receiver_keyboard_and_ambiguous_xinput_are_rejected() {
        let base = r"USB\VID_1234&PID_5678\ONE";
        let mut all = vec![
            node(r"HID\VID_1234&PID_5678\PAD", &[base], true, false, false),
            node(base, &[base], true, true, false),
            node(
                r"HID\VID_1234&PID_5678\KEYBOARD",
                &[base],
                false,
                false,
                true,
            ),
        ];
        assert!(plan(&all[0].id, &all).is_err());
        all.pop();
        all.push(node(
            r"USB\VID_1234&PID_5678&MI_02\TWO",
            &[base],
            true,
            true,
            false,
        ));
        assert!(plan(&all[0].id, &all).is_err());
    }
    #[test]
    fn existing_hidden_virtual_with_same_vid_is_not_unhidden_or_ignored() {
        let root = r"ROOT\HIDCLASS\MS01";
        let nodes = [node(
            r"HID\VID_054C&PID_09CC\VIRTUAL",
            &[root],
            true,
            false,
            false,
        )];
        assert!(verify(&nodes, &[root.into()], &[root.into()], &[], true, true).is_err());
        assert!(verify(&nodes, &[], &[root.into()], &[], true, true).is_ok());
        assert!(verify(&[], &[], &[root.into()], &[], true, false).is_ok());
    }
}
