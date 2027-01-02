use std::fs;
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::checker::{core_of, publish, release};
use crate::core::{Activity, now};
use crate::{WINDOW, package};

const FIRST_LOOK: Duration = Duration::from_mins(10);
const LOOK_EVERY: u64 = 24 * 60 * 60;
const TICK: Duration = Duration::from_mins(15);
const AFTER_UPDATE: &str = "after-update";
const AFTER_UPDATE_FRESH: u64 = 10 * 60;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Store,
    Direct,
    // Development builds, and release builds made before the update signing key existed.
    #[default]
    None,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Updates {
    pub version: String,
    pub source: Source,
    pub available: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum After {
    Background,
    Window,
}

#[derive(Default)]
pub struct Pending(Mutex<Option<Found>>);

struct Found {
    update: Update,
    bytes: Option<Vec<u8>>,
}

pub fn source(app: &AppHandle) -> Source {
    if package::packaged() {
        Source::Store
    } else if cfg!(debug_assertions) || !signing_key_set(app) {
        Source::None
    } else {
        Source::Direct
    }
}

fn signing_key_set(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(serde_json::Value::as_str)
        .is_some_and(|key| !key.is_empty())
}

pub async fn run(app: AppHandle) {
    if source(&app) != Source::Direct {
        return;
    }
    tokio::time::sleep(FIRST_LOOK).await;
    let mut looked = 0;
    loop {
        if now() >= looked + LOOK_EVERY {
            looked = now();
            look(&app).await;
        }
        install_quietly(&app).await;
        tokio::time::sleep(TICK).await;
    }
}

async fn look(app: &AppHandle) {
    let Ok(updater) = app.updater() else {
        return;
    };
    let Ok(update) = updater.check().await else {
        return;
    };
    let available = update.as_ref().map(|update| update.version.clone());
    *pending(app) = update.map(|update| Found {
        update,
        bytes: None,
    });
    core_of(app).lock().updates.available = available;
    publish(app);
}

// An automatic update installs only while nobody has the window open and nothing else runs, so
// it never closes the window under someone or interrupts a check or a Steam restart.
fn quiet(app: &AppHandle) -> bool {
    let core = core_of(app);
    let inner = core.lock();
    inner.settings.auto_update
        && inner.activity == Activity::Idle
        && app.get_webview_window(WINDOW).is_none()
}

// The download claims the app like a check does, so it never shares the line with a speed test.
async fn install_quietly(app: &AppHandle) {
    if !quiet(app) {
        return;
    }
    let Some((update, downloaded)) = pending(app)
        .as_ref()
        .map(|found| (found.update.clone(), found.bytes.is_some()))
    else {
        return;
    };
    if !downloaded && !download(app, &update).await {
        return;
    }
    if quiet(app) {
        install(app, After::Background).await;
    }
}

async fn download(app: &AppHandle, update: &Update) -> bool {
    if !core_of(app).claim(Activity::Updating) {
        return false;
    }
    let downloaded = update.download(|_, _| {}, || {}).await;
    release(app);
    let Ok(bytes) = downloaded else {
        forget(app);
        return false;
    };
    if let Some(found) = pending(app).as_mut() {
        found.bytes = Some(bytes);
    }
    true
}

pub async fn install(app: &AppHandle, after: After) {
    let core = core_of(app);
    if !core.claim(Activity::Updating) {
        return;
    }
    let Some(Found { update, bytes }) = pending(app).take() else {
        release(app);
        return;
    };
    publish(app);
    let bytes = match bytes {
        Some(bytes) => Ok(bytes),
        None => update.download(|_, _| {}, || {}).await,
    };
    let marker = core.dir().join(AFTER_UPDATE);
    let installed = bytes.and_then(|bytes| {
        let _ = fs::write(&marker, format!("{} {}", word(after), now()));
        // On Windows this starts the installer and ends the app. The installer starts it again.
        update.install(bytes)
    });
    if installed.is_err() {
        let _ = fs::remove_file(&marker);
        {
            let mut inner = core.lock();
            inner.updates.available = None;
            inner.notice =
                Some("The update didn't install. Download Region tries again tomorrow.".to_owned());
        }
        release(app);
    }
}

// A download that failed is not retried every tick. The next daily look finds the update again.
fn forget(app: &AppHandle) {
    *pending(app) = None;
    core_of(app).lock().updates.available = None;
    publish(app);
}

fn pending(app: &AppHandle) -> std::sync::MutexGuard<'_, Option<Found>> {
    app.state::<Pending>()
        .inner()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

fn word(after: After) -> &'static str {
    match after {
        After::Background => "background",
        After::Window => "window",
    }
}

// The installer restarts the app with the arguments it had. This note says whether the restarted
// app opens its window, so an update nobody asked to watch stays out of sight.
pub fn after_update(dir: &Path) -> Option<After> {
    let path = dir.join(AFTER_UPDATE);
    let note = fs::read_to_string(&path).ok()?;
    let _ = fs::remove_file(&path);
    let (after, at) = note.trim().split_once(' ')?;
    let at: u64 = at.parse().ok()?;
    if now().saturating_sub(at) > AFTER_UPDATE_FRESH {
        return None;
    }
    [After::Background, After::Window]
        .into_iter()
        .find(|&known| word(known) == after)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_note_once_and_only_while_fresh() {
        let dir =
            std::env::temp_dir().join(format!("downloadregion-update-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(AFTER_UPDATE);

        fs::write(&path, format!("background {}", now())).unwrap();
        assert_eq!(after_update(&dir), Some(After::Background));
        assert_eq!(after_update(&dir), None);

        fs::write(&path, format!("window {}", now())).unwrap();
        assert_eq!(after_update(&dir), Some(After::Window));

        fs::write(
            &path,
            format!("background {}", now() - AFTER_UPDATE_FRESH - 1),
        )
        .unwrap();
        assert_eq!(after_update(&dir), None);
        assert!(!path.exists());

        fs::write(&path, "sideways 1").unwrap();
        assert_eq!(after_update(&dir), None);

        fs::remove_dir_all(&dir).unwrap();
    }
}
