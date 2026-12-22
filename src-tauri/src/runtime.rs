use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = &app.state::<crate::distribution::Layout>().data {
        return Ok(path.clone());
    }
    app.path().app_data_dir().map_err(|e| e.to_string())
}
pub fn resources(app: &AppHandle) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
    }
    Ok(app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("resources"))
}
pub fn engine_path(app: &AppHandle) -> Result<PathBuf, String> {
    binary_path(app, "motion-engine.exe")
}
pub fn probe_path(app: &AppHandle) -> Result<PathBuf, String> {
    binary_path(app, "motion-probe.exe")
}
fn binary_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../target/studio-dev-runtime")
            .join(crate::installers::runtime_hash(name)?)
            .join(name));
    }
    Ok(resources(app)?.join(name))
}
