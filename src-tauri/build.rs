fn main() {
    let catalog = "../target/ms-plugins/catalog.json";
    println!("cargo:rerun-if-changed={catalog}");
    println!("cargo:rerun-if-changed=../src/plugins.json");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    for id in ["dualsense", "flydigi"] {
        let path = format!("../target/ms-plugins/{id}.msplugin");
        println!("cargo:rerun-if-changed={path}");
        let bytes = std::fs::read(&path).unwrap_or_else(|error| {
            if std::env::var("PROFILE").as_deref() == Ok("release") { panic!("Build plugins first: {error}"); }
            vec![]
        });
        std::fs::write(out.join(format!("{id}.msplugin")), bytes).unwrap();
    }
    let data = std::fs::read_to_string(catalog).unwrap_or_else(|_| "{}".to_string());
    std::fs::write(out.join("plugin-catalog.json"), data).unwrap();
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/DELAYLOAD:SDL3.dll");
    }
    tauri_build::build();
}
