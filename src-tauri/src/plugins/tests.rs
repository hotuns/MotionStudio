use super::*;
#[test]
#[ignore = "requires the built previews; run npm run test:plugins"]
fn all_but_training_ship_with_studio_and_respect_uninstall() {
    let root = tempfile::tempdir().unwrap();
    provision_bundled(root.path()).unwrap();
    assert!(bundle("training").is_none());
    assert!(!enabled(root.path(), "training"));
    for id in REGISTRY.keys().filter(|id| id.as_str() != "training") {
        let plugin = Plugin::new(root.path(), id).unwrap();
        let bytes = bundle(id).unwrap();
        assert!(enabled(root.path(), id));
        assert_eq!(fs::read(plugin.file()).unwrap(), bytes);
        plugin.change(Action::Pin).unwrap();
        provision_bundled(root.path()).unwrap();
        assert!(plugin.prefs().unwrap().pinned);
        plugin.change(Action::Remove).unwrap();
        provision_bundled(root.path()).unwrap();
        assert!(!plugin.file().exists());
        assert!(!plugin.prefs().unwrap().pinned);
        plugin.install(bytes, None).unwrap();
        assert!(!plugin.file().with_extension("removed").exists());
        assert!(enabled(root.path(), id));
    }
    let flydigi = Plugin::new(root.path(), "flydigi").unwrap();
    assert!(flydigi.install(bundle("dualsense").unwrap(), None).is_err());
}

fn legacy_disable(plugin: &Plugin<'_>) {
    let mut prefs = plugin.prefs().unwrap();
    prefs.disabled = true;
    atomic_write(&plugin.file().with_extension("state.json"), &serde_json::to_vec(&prefs).unwrap()).unwrap();
}

#[test]
fn traversal_and_unregistered_plugins_are_rejected() {
    for id in [
        "..",
        "training.js",
        "unknown",
        "../training",
        "training/",
        "TRAINING",
    ] {
        assert!(Plugin::new(Path::new("."), id).is_err());
    }
}
#[test]
#[ignore = "requires the built preview; run npm run test:plugins"]
fn dualsense_install_pin_disable_remove() {
    let root = tempfile::tempdir().unwrap();
    let p = Plugin::new(root.path(), "dualsense").unwrap();
    provision_bundled(root.path()).unwrap();
    assert!(enabled(root.path(), "dualsense"));
    assert!(!enabled(root.path(), "training"));
    p.change(Action::Pin).unwrap();
    assert!(enabled(root.path(), "dualsense"));
    legacy_disable(&p);
    provision_bundled(root.path()).unwrap();
    assert!(p.prefs().unwrap().pinned);
    assert!(!enabled(root.path(), "dualsense"));
    p.change(Action::Enable).unwrap();
    p.change(Action::Remove).unwrap();
    provision_bundled(root.path()).unwrap();
    assert!(!enabled(root.path(), "dualsense"));
    p.install(bundle("dualsense").unwrap(), None).unwrap();
    assert!(enabled(root.path(), "dualsense"));
    assert!(!p.prefs().unwrap().pinned);
}

#[test]
#[ignore = "requires the built preview; run npm run test:plugins"]
fn training_lifecycle_preserves_user_choices_and_rejects_tampering() {
    let root = tempfile::tempdir().unwrap();
    let p = Plugin::new(root.path(), "training").unwrap();
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/ms-plugins/training.msplugin");
    let bytes = fs::read(file).unwrap();
    p.install(&bytes, None).unwrap();
    assert!(p.active().is_ok());
    assert!(package::parse("training", &bytes, true).is_err());
    let mut data: Value = serde_json::from_slice(&bytes).unwrap();
    data["code"] = json!("wrong");
    assert!(p
        .install(&serde_json::to_vec(&data).unwrap(), None)
        .is_err());
    assert!(p.active().is_ok());
    p.change(Action::Pin).unwrap();
    legacy_disable(&p);
    assert!(p.active().is_err());
    assert!(p.change(Action::Pin).is_err());
    p.install(&bytes, None).unwrap();
    assert!(p.active().is_err());
    p.change(Action::Enable).unwrap();
    assert!(p.prefs().unwrap().pinned);
    p.change(Action::Unpin).unwrap();
    assert!(!p.prefs().unwrap().pinned);
    let personal = root.path().join("personal");
    fs::create_dir(&personal).unwrap();
    for name in ["library.json", "reports.json", "reports.json.bak"] {
        fs::write(personal.join(name), "{}").unwrap();
    }
    p.change(Action::Pin).unwrap();
    p.change(Action::Remove).unwrap();
    assert!(!p.prefs().unwrap().pinned);
    assert!(personal.join("reports.json").exists());
    p.install(&bytes, None).unwrap();
    p.change(Action::RemoveData).unwrap();
    assert!(personal.join("library.json").exists());
    assert!(!personal.join("reports.json").exists());
    assert!(!personal.join("reports.json.bak").exists());
}
#[test]
#[ignore = "requires the built previews; run npm run test:plugins"]
fn lab_and_training_have_independent_packages_and_preferences() {
    let root = tempfile::tempdir().unwrap();
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/ms-plugins");
    let training = Plugin::new(root.path(), "training").unwrap();
    let lab = Plugin::new(root.path(), "lab").unwrap();
    let bytes = fs::read(dir.join("lab.msplugin")).unwrap();
    assert_eq!(bytes, bundle("lab").unwrap());
    provision_bundled(root.path()).unwrap();
    assert!(lab.file().exists());
    assert!(training.install(&bytes, None).is_err());
    assert!(package::parse("lab", &bytes, true).is_err());
    training
        .install(&fs::read(dir.join("training.msplugin")).unwrap(), None)
        .unwrap();
    training.change(Action::Pin).unwrap();
    lab.install(&bytes, None).unwrap();
    assert!(!lab.prefs().unwrap().pinned);
    lab.change(Action::Pin).unwrap();
    legacy_disable(&lab);
    provision_bundled(root.path()).unwrap();
    assert!(!enabled(root.path(), "lab"));
    assert!(enabled(root.path(), "training"));
    lab.change(Action::Enable).unwrap();
    assert!(lab.prefs().unwrap().pinned);
    assert!(enabled(root.path(), "lab"));
    let reports = root.path().join("personal/reports.json");
    fs::create_dir_all(reports.parent().unwrap()).unwrap();
    fs::write(&reports, "[]").unwrap();
    lab.change(Action::RemoveData).unwrap();
    assert!(reports.exists());
    assert!(!enabled(root.path(), "lab"));
    assert!(!lab.prefs().unwrap().pinned);
    assert!(training.prefs().unwrap().pinned);
    assert!(enabled(root.path(), "training"));
}

#[test]
fn auxiliary_windows_can_only_load_the_overlay_entry() {
    for label in [
        crate::controller_overlay::LABEL,
        crate::quick::MAP,
        crate::quick::TUNE,
    ] {
        assert!(permitted_window(label, "overlay", Some("window")));
        assert!(!permitted_window(label, "overlay", None));
        assert!(!permitted_window(label, "training", Some("window")));
        assert!(!permitted_window(label, "lab", Some("window")));
    }
    assert!(!permitted_window("main", "overlay", Some("window")));
    assert!(!permitted_window(
        "binding-window",
        "overlay",
        Some("window")
    ));
}

#[test]
#[ignore = "requires the built preview; run npm run test:plugins"]
fn overlay_module_is_available_only_when_verified_and_enabled() {
    let root = tempfile::tempdir().unwrap();
    let overlay = Plugin::new(root.path(), "overlay").unwrap();
    let bytes = fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/ms-plugins/overlay.msplugin"),
    )
    .unwrap();
    assert!(overlay_module(root.path()).is_none());
    overlay.install(&bytes, None).unwrap();
    let (hash, script) = overlay_module(root.path()).unwrap();
    assert_eq!(hash, BUNDLED["overlay"].sha256);
    assert!(script.starts_with(b"window.MSOverlay="));
    overlay.change(Action::Pin).unwrap();
    legacy_disable(&overlay);
    assert!(overlay_module(root.path()).is_none());
    overlay.change(Action::Enable).unwrap();
    assert!(overlay.prefs().unwrap().pinned);
    assert_eq!(overlay_module(root.path()).unwrap().1, script);
    fs::write(overlay.file(), b"bad package").unwrap();
    assert!(overlay_module(root.path()).is_none());
    overlay.change(Action::Remove).unwrap();
    assert!(overlay_module(root.path()).is_none());
}

#[test]
fn compatibility_uses_an_exclusive_upper_bound_and_api_generation() {
    let mut meta = Manifest {
        format: "msplugin-v1".into(),
        id: "training".into(),
        version: "1.0.0".parse().unwrap(),
        api: 1,
        min_host: env!("CARGO_PKG_VERSION").parse().unwrap(),
        max_host: "1000.0.0".parse().unwrap(),
        size: 1,
        sha256: "a".repeat(64),
        notes: String::new(),
    };
    assert!(meta.compatible());
    meta.api = 2;
    assert!(!meta.compatible());
    meta.api = 1;
    meta.max_host = meta.min_host.clone();
    meta.min_host = "0.0.0".parse().unwrap();
    assert!(!meta.compatible());
}
