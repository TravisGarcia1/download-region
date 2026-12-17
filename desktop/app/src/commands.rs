// Tauri hands every command its arguments by value.
#![allow(clippy::needless_pass_by_value)]

use tauri::AppHandle;

use crate::checker::{self, core_of, publish};
use crate::core::View;
use crate::settings::Schedule;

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
pub fn set_schedule(app: AppHandle, schedule: Schedule) {
    let core = core_of(&app);
    core.lock().settings.schedule = schedule;
    core.save_settings();
    core.replan.notify_one();
    publish(&app);
}

#[tauri::command]
pub fn set_start_with_windows(app: AppHandle, enabled: bool) {
    let core = core_of(&app);
    core.lock().settings.start_with_windows = enabled;
    core.save_settings();
    crate::sync_autostart(&app, enabled);
    publish(&app);
}
