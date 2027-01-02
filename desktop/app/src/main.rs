#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod checker;
mod commands;
mod core;
mod memory;
mod network;
mod package;
mod plan;
mod settings;
mod startup;
mod store;
mod updates;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;

use crate::checker::{core_of, publish};
use crate::core::{Activity, Core, label};
use crate::updates::{After, Pending, Source, Updates};

pub const BACKGROUND: &str = "--background";
pub const TRAY: &str = "main";
pub const WINDOW: &str = "main";

fn main() {
    let background = std::env::args().any(|arg| arg == BACKGROUND) || package::started_at_sign_in();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == BACKGROUND) {
                show(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            commands::refresh,
            commands::check_now,
            commands::switch_now,
            commands::not_now,
            commands::restore_original,
            commands::set_settings,
            commands::install_update
        ])
        .setup(move |app| {
            let dir = app.path().app_local_data_dir()?;
            let after_update = updates::after_update(&dir);
            let background = after_update.map_or(background, |after| after == After::Background);
            let (core, first_run) = Core::load(dir);
            let version = app.package_info().version.to_string();
            let source = updates::source(app.handle());
            {
                let mut inner = core.lock();
                if first_run {
                    inner.notice = Some(welcome(source));
                } else if after_update.is_some() {
                    inner.notice = Some(format!("Updated to version {version}."));
                }
                inner.updates = Updates {
                    version,
                    source,
                    available: None,
                };
            }
            let core = Arc::new(core);
            app.manage(Arc::clone(&core));
            app.manage(Pending::default());
            if first_run {
                core.save_settings();
            }
            tauri::async_runtime::spawn(sync_start_at_sign_in(app.handle().clone(), false));
            build_tray(app)?;
            if first_run || !background {
                show(app.handle());
            }
            tauri::async_runtime::spawn(checker::run(app.handle().clone()));
            tauri::async_runtime::spawn(checker::watch(app.handle().clone()));
            tauri::async_runtime::spawn(updates::run(app.handle().clone()));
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

// The defaults change Windows settings, so the first window says so where it can be seen without
// scrolling, next to the settings that undo them.
fn welcome(source: Source) -> String {
    let defaults = if source == Source::Direct {
        "starts with Windows, checks every 12 hours and updates itself"
    } else {
        "starts with Windows and checks every 12 hours"
    };
    format!("Download Region {defaults}. You can change this in Settings below.")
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
            .inner_size(460.0, 760.0)
            .min_inner_size(360.0, 520.0)
            .decorations(false)
            .shadow(true)
            .maximizable(false)
            .prevent_overflow()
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

// `asked` is true when the person just changed the setting in the window.
pub async fn sync_start_at_sign_in(app: AppHandle, asked: bool) {
    let core = core_of(&app);
    let wanted = core.lock().settings.start_with_windows;
    let actual = if package::packaged() {
        tauri::async_runtime::spawn_blocking(move || package::start_at_sign_in(wanted).ok())
            .await
            .ok()
            .flatten()
    } else if cfg!(debug_assertions) {
        None
    } else {
        Some(startup::sync(wanted, asked))
    };
    let Some(actual) = actual.filter(|&actual| actual != wanted) else {
        return;
    };
    {
        let mut inner = core.lock();
        inner.settings.start_with_windows = actual;
        if wanted {
            inner.notice = Some(
                "Start with Windows is turned off for Download Region in Windows Settings. Turn it back on under Apps, then Startup."
                    .to_owned(),
            );
        }
    }
    core.save_settings();
    publish(&app);
}

pub fn notify_offer(app: &AppHandle, to: u32, from: u32) {
    let title = "Faster Steam region found";
    let body = format!(
        "{} tested faster than {}. Open Download Region to switch.",
        label(to),
        label(from)
    );
    if package::packaged() {
        let _ = package::notify(title, &body);
    } else {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}
