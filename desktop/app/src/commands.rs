// Tauri hands every command its arguments by value.
#![allow(clippy::needless_pass_by_value)]

use tauri::AppHandle;

use crate::checker::{self, core_of, publish};
use crate::core::View;
use crate::settings::Settings;
use crate::updates::{self, After};

#[tauri::command]
pub fn snapshot(app: AppHandle) -> View {
    core_of(&app).view()
}

#[tauri::command]
pub async fn refresh(app: AppHandle) {
    checker::refresh(&app).await;
}

#[tauri::command]
pub fn check_now(app: AppHandle) {
    crate::request_check(&app);
}

#[tauri::command]
pub async fn switch_now(app: AppHandle) {
    checker::switch_now(&app).await;
}

#[tauri::command]
pub fn not_now(app: AppHandle) {
    checker::not_now(&app);
}

#[tauri::command]
pub async fn restore_original(app: AppHandle) {
    checker::restore_original(&app).await;
}

#[tauri::command]
pub async fn set_settings(app: AppHandle, settings: Settings) {
    let core = core_of(&app);
    let previous = std::mem::replace(&mut core.lock().settings, settings.clone());
    core.save_settings();
    if previous.schedule != settings.schedule {
        core.replan.notify_one();
    }
    if previous.start_with_windows != settings.start_with_windows {
        crate::sync_start_at_sign_in(app.clone(), true).await;
    }
    publish(&app);
}

#[tauri::command]
pub async fn install_update(app: AppHandle) {
    updates::install(&app, After::Window).await;
}
