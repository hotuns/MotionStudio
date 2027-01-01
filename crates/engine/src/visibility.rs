//! Session-owned physical-controller hiding; no input/output algorithms here.
use serde::{Deserialize, Serialize};

pub const SESSION_JOURNAL: &str = "hidhide-session.json";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct VisibilityStatus {
    pub requested: bool,
    pub active: bool,
    pub hidden_paths: Vec<String>,
    /// Updated by the existing lease audit. The observer never opens HidHide.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub probe_exempt: Option<bool>,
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
pub mod probe;
#[cfg(windows)]
pub use topology::{controller_groups, preview, steam_label, steam_slot, InterfacePreview};
#[cfg(windows)]
pub fn hide_target_ready(path: &str, target: Option<&str>, ids: &[String]) -> bool {
    if let Some(id) = target {
        return matches!(topology::selected(&format!("pad-group:{id}"), None, ids), Ok(Some(_)));
    }
    crate::sdl::is_gameinput_path(path) || matches!(topology::selected(path, None, ids), Ok(Some(_)))
}
#[cfg(windows)]
pub use session::{acquire, heartbeat, preparing, recover, release, run_helper, verify_outputs};

#[cfg(windows)]
pub(crate) fn composite_present(serial: &str) -> bool {
    topology::inventory().iter().any(|node| {
        std::iter::once(&node.id).chain(&node.parents).any(|id|
            id.rsplit('\\').next().is_some_and(|s| s.eq_ignore_ascii_case(serial)))
    })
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
pub fn acquire(_: &str, _: Option<&str>, _: &[String]) -> anyhow::Result<Option<VisibilityStatus>> {
    anyhow::bail!("自动隐藏需要 Windows 和 HidHide")
}
#[cfg(not(windows))]
pub fn verify_outputs(_: Vec<String>, _: bool) -> anyhow::Result<()> {
    anyhow::bail!("自动隐藏需要 Windows")
}
