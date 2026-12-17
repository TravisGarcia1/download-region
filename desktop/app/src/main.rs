#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod checker;
mod commands;
mod core;
mod memory;
mod plan;
mod settings;
mod store;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

use crate::checker::core_of;
use crate::core::{Activity, Core, label};

const BACKGROUND: &str = "--background";
pub const TRAY: &str = "main";
const WINDOW: &str = "main";

fn main() {
    let background = std::env::args().any(|arg| arg == BACKGROUND);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![BACKGROUND]),
        ))
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            commands::refresh,
            commands::check_now,
            commands::switch_now,
            commands::not_now,
            commands::set_schedule,
            commands::set_start_with_windows
        ])
        .setup(move |app| {
            let (core, first_run) = Core::load(app.path().app_local_data_dir()?);
            let core = Arc::new(core);
            app.manage(Arc::clone(&core));
            if first_run {
                core.save_settings();
            }
            sync_autostart(app.handle(), core.lock().settings.start_with_windows);
            build_tray(app)?;
            if !background {
                show(app.handle());
            }
            tauri::async_runtime::spawn(checker::run(app.handle().clone()));
            tauri::async_runtime::spawn(checker::watch(app.handle().clone()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Download Region could not start")
        .run(|_, event| {
            // The window is only open while someone looks at it, so closing it must not end the
            // app. Quit in the tray menu exits with a code and is let through.
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Download Region", true, None::<&str>)?;
    let check = MenuItem::with_id(app, "check", "Check now", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &check, &separator, &quit])?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Download Region")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "check" => request_check(app),
            "quit" => checker::quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    } else {
        let _ = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
            .title("Download Region")
            .inner_size(460.0, 720.0)
            .min_inner_size(360.0, 520.0)
            .center()
            .build();
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        checker::refresh(&handle).await;
    });
}

pub fn request_check(app: &AppHandle) {
    let core = core_of(app);
    if core.lock().activity == Activity::Idle {
        core.check_now.notify_one();
    }
}

// Development builds never register themselves to start with Windows.
pub fn sync_autostart(app: &AppHandle, wanted: bool) {
    if cfg!(debug_assertions) {
        return;
    }
    let autostart = app.autolaunch();
    match autostart.is_enabled() {
        Ok(on) if on == wanted => {}
        _ if wanted => {
            let _ = autostart.enable();
        }
        _ => {
            let _ = autostart.disable();
        }
    }
}

pub fn notify_offer(app: &AppHandle, to: u32, from: u32) {
    let _ = app
        .notification()
        .builder()
        .title("A faster Steam download region")
        .body(format!(
            "{} measured clearly faster than {}. Open Download Region to switch.",
            label(to),
            label(from)
        ))
        .show();
}
