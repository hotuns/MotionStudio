//! Session-owned physical-controller hiding; no input/output algorithms here.
use serde::{Deserialize, Serialize};

pub const SESSION_JOURNAL: &str = "hidhide-session.json";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct VisibilityStatus {
    pub requested: bool,
    pub active: bool,
    pub hidden_paths: Vec<String>,
    pub error: Option<String>,
}

pub mod policy;
#[cfg(windows)]
mod control;
#[cfg(windows)]
pub use control::{authorize_engine, inspect, native_image_path, InspectionError};
#[cfg(windows)]
mod session;
#[cfg(windows)]
mod topology;
#[cfg(windows)]
pub use topology::controller_groups;
#[cfg(windows)]
pub fn hide_target_ready(path: &str, target: Option<&str>) -> bool {
    if let Some(id) = target {
        return matches!(topology::selected(&format!("pad-group:{id}"), None), Ok(Some(_)));
    }
    crate::sdl::is_gameinput_path(path) || matches!(topology::selected(path, None), Ok(Some(_)))
}
#[cfg(windows)]
pub use session::{acquire, heartbeat, preparing, recover, release, run_helper, verify_outputs};

/// Read-only inventory used to protect native ViGEm output created by this session.
#[cfg(windows)]
pub(crate) fn virtual_output_ids() -> Vec<String> {
    topology::virtual_ids(&topology::inventory())
}

#[cfg(windows)]
pub(crate) fn wait_for_composite(serial: &str) -> anyhow::Result<Vec<String>> {
    let until = std::time::Instant::now() + std::time::Duration::from_secs(8);
    loop {
        let ids: Vec<_> = topology::inventory().into_iter().filter(|n| n.gaming &&
            std::iter::once(&n.id).chain(&n.parents).any(|id| id.rsplit('\\').next().is_some_and(|part| part.eq_ignore_ascii_case(serial))))
            .map(|n| n.id).collect();
        if !ids.is_empty() { return Ok(ids); }
        anyhow::ensure!(std::time::Instant::now() < until, "Timed out waiting for the virtual DualSense HID/audio composite device");
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

/// Target readiness can precede the HID/XInput interface becoming enumerable.
/// Finish identifying the new pad before merging its IDs with keyboard/mouse IDs.
#[cfg(windows)]
pub(crate) fn wait_for_virtual_gamepad(baseline: &[String]) -> anyhow::Result<Vec<String>> {
    use std::time::{Duration, Instant};
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let nodes = topology::inventory();
        let virtual_ids = topology::virtual_ids(&nodes);
        let ids: Vec<_> = nodes
            .iter()
            .filter(|node| {
                (node.gaming || node.xinput)
                    && policy::contains(&virtual_ids, &node.id)
                    && !policy::contains(baseline, &node.id)
            })
            .map(|node| node.id.clone())
            .collect();
        if !ids.is_empty() {
            return Ok(ids);
        }
        anyhow::ensure!(
            Instant::now() < deadline,
            "ViGEm 虚拟手柄已创建，但等待 HID/XInput 游戏接口枚举超时，已暂停输出"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[cfg(not(windows))]
pub fn release() -> anyhow::Result<VisibilityStatus> {
    Ok(VisibilityStatus::default())
}
#[cfg(not(windows))]
pub fn heartbeat() -> anyhow::Result<Option<VisibilityStatus>> {
    Ok(None)
}
#[cfg(not(windows))]
pub fn preparing() -> anyhow::Result<()> {
    Ok(())
}
#[cfg(not(windows))]
pub fn recover() -> anyhow::Result<VisibilityStatus> {
    Ok(VisibilityStatus::default())
}
#[cfg(not(windows))]
pub fn acquire(_: &str, _: Option<&str>) -> anyhow::Result<Option<VisibilityStatus>> {
    anyhow::bail!("自动隐藏需要 Windows 和 HidHide")
}
#[cfg(not(windows))]
pub fn verify_outputs(_: Vec<String>, _: bool) -> anyhow::Result<()> {
    anyhow::bail!("自动隐藏需要 Windows")
}
