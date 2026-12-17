const COMMANDS: &[&str] = &[
    "snapshot",
    "refresh",
    "check_now",
    "switch_now",
    "not_now",
    "set_schedule",
    "set_start_with_windows",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("the Tauri build step failed");
}
