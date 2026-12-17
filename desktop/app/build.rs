const COMMANDS: &[&str] = &[
    "snapshot",
    "refresh",
    "check_now",
    "switch_now",
    "not_now",
    "restore_original",
    "set_settings",
    "install_update",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("the Tauri build step failed");
}
