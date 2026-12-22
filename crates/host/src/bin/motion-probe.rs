//! Independent, ordinary-user observer. This entry never starts the engine.
fn main() -> anyhow::Result<()> {
    motion_core::visibility::probe::run()
}
