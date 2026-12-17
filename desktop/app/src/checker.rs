use std::sync::Arc;
use std::time::Duration;

use downloadregion_engine::config::{self, Change};
use downloadregion_engine::measure::QUICK;
use downloadregion_engine::policy::{self, Action, SteamState};
use downloadregion_engine::steam::{self, Install};
use downloadregion_engine::survey::{RegionResult, survey};
use downloadregion_engine::{content_log, http_client};
use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Emitter, Manager};

use crate::TRAY;
use crate::core::{Activity, Core, Steam, label, now};
use crate::memory::{self, Check, Row};
use crate::plan;

const SPEED_TESTS: usize = 3;
const REPLAN_EVERY: Duration = Duration::from_mins(10);
const WATCH_EVERY: Duration = Duration::from_secs(30);

pub fn core_of(app: &AppHandle) -> Arc<Core> {
    Arc::clone(app.state::<Arc<Core>>().inner())
}

pub fn publish(app: &AppHandle) {
    let core = core_of(app);
    let _ = app.emit("state", core.view());
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_tooltip(Some(core.tooltip()));
    }
}

pub struct Look {
    install: Option<Install>,
    state: SteamState,
    current: Option<u32>,
}

fn look() -> Look {
    let Some(install) = Install::locate() else {
        return Look {
            install: None,
            state: SteamState::Closed,
            current: None,
        };
    };
    let setting = config::read(&install.config()).unwrap_or_default();
    let log = content_log::read(&install.content_log()).ok();
    let state = steam::is_running().map_or(SteamState::Unknown, |running| {
        policy::steam_state(running, log.as_ref())
    });
    let current = setting
        .chosen
        .or(log.as_ref().and_then(|log| log.cell))
        .or(setting.steam_pick);
    Look {
        install: Some(install),
        state,
        current,
    }
}

pub async fn refresh(app: &AppHandle) -> Option<Look> {
    let look = spawn_blocking(look).await.ok()?;
    {
        let core = core_of(app);
        let mut inner = core.lock();
        inner.steam = if look.install.is_some() {
            look.state.into()
        } else {
            Steam::Missing
        };
        inner.current = look.current;
    }
    publish(app);
    Some(look)
}

pub async fn run(app: AppHandle) {
    let core = core_of(&app);
    refresh(&app).await;
    switch_if_steam_closed(&app).await;
    loop {
        let wait = core
            .next_check()
            .map(|at| Duration::from_secs(at.saturating_sub(now())));
        // Waking every few minutes keeps the plan on wall-clock time across sleep and hibernate.
        let due = wait.is_some_and(|w| w <= REPLAN_EVERY);
        let manual = tokio::select! {
            () = core.check_now.notified() => true,
            () = core.replan.notified() => continue,
            () = tokio::time::sleep(wait.filter(|_| due).unwrap_or(REPLAN_EVERY)) => {
                if !due {
                    continue;
                }
                false
            }
        };
        check(&app, manual).await;
    }
}

pub async fn watch(app: AppHandle) {
    let core = core_of(&app);
    loop {
        tokio::time::sleep(WATCH_EVERY).await;
        let waiting = {
            let inner = core.lock();
            inner.activity == Activity::Idle
                && inner
                    .memory
                    .offer
                    .is_some_and(|offer| plan::still_fresh(&offer, now()))
        };
        if waiting {
            switch_if_steam_closed(&app).await;
        }
    }
}

async fn check(app: &AppHandle, manual: bool) {
    let core = core_of(app);
    let checking = Activity::Checking {
        done: 0,
        total: 0,
        rows: Vec::new(),
    };
    if !core.claim(checking) {
        core.lock().retry_at = Some(now() + plan::BUSY_RETRY);
        return;
    }
    if let Some((install, look)) = ready(app, manual).await {
        let results = measure(app, look.current).await;
        conclude(app, install, &look, &results).await;
    }
    release(app);
}

async fn ready(app: &AppHandle, manual: bool) -> Option<(Install, Look)> {
    let core = core_of(app);
    let mut look = refresh(app).await?;
    let Some(install) = look.install.take() else {
        let mut inner = core.lock();
        inner.notice = Some(
            "Steam was not found on this PC. Install Steam or start it once, and Download Region looks again in 15 minutes."
                .to_owned(),
        );
        inner.retry_at = Some(now() + plan::BUSY_RETRY);
        return None;
    };
    let busy = matches!(
        look.state,
        SteamState::Downloading | SteamState::Playing | SteamState::Unknown
    );
    if busy && !manual {
        core.lock().retry_at = Some(now() + plan::BUSY_RETRY);
        return None;
    }
    Some((install, look))
}

async fn measure(app: &AppHandle, current: Option<u32>) -> Vec<RegionResult> {
    let core = core_of(app);
    {
        let mut inner = core.lock();
        inner.notice = None;
        inner.retry_at = None;
    }
    publish(app);
    let Ok(client) = http_client() else {
        return Vec::new();
    };
    survey(
        &client,
        current,
        QUICK,
        SPEED_TESTS,
        |result, done, total| {
            if let Activity::Checking {
                done: d,
                total: t,
                rows,
            } = &mut core.lock().activity
            {
                *d = done;
                *t = total;
                rows.push(Row::from_result(result));
            }
            publish(app);
        },
    )
    .await
}

async fn conclude(app: &AppHandle, install: Install, look: &Look, results: &[RegionResult]) {
    let core = core_of(app);
    let state = refresh(app)
        .await
        .map_or(SteamState::Unknown, |after| after.state);
    let action = look.current.map_or(Action::Keep, |current| {
        policy::decide(current, results, state)
    });
    let at = now();
    let mut announce = None;
    let mut apply = None;
    {
        let mut inner = core.lock();
        inner.memory.last = Some(Check {
            at,
            current: look.current,
            rows: memory::measured_rows(results),
            during_download: look.state == SteamState::Downloading,
        });
        if results.iter().all(|r| r.speed.is_none()) {
            inner.notice = Some(
                "No region answered. Check your internet connection. Download Region tries again at the next check."
                    .to_owned(),
            );
        }
        let previous = inner.memory.offer;
        inner.memory.offer = match (action, look.current) {
            (Action::Offer(cell), Some(from)) => {
                let offer = plan::offer(previous.as_ref(), cell, from, at);
                if plan::announce(previous.as_ref(), &offer) {
                    announce = Some(offer);
                }
                Some(offer)
            }
            (Action::Apply(cell), _) => {
                apply = Some(cell);
                None
            }
            _ => None,
        };
    }
    core.save_memory();
    if let Some(cell) = apply {
        core.lock().activity = Activity::Switching { slow: false };
        publish(app);
        switch_closed_steam(app, install, cell).await;
    }
    if let Some(offer) = announce {
        crate::notify_offer(app, offer.cell, offer.from);
    }
}

// Steam reads the region only when it starts, so a fresh offer can wait for Steam to close. It is
// dropped when Steam no longer uses the region it was measured against: the user chose another.
async fn switch_if_steam_closed(app: &AppHandle) {
    let core = core_of(app);
    let fresh = |core: &Core| {
        core.lock()
            .memory
            .offer
            .filter(|offer| plan::still_fresh(offer, now()))
    };
    if fresh(&core).is_none() {
        return;
    }
    let closed = spawn_blocking(|| steam::is_running().is_ok_and(|running| !running))
        .await
        .unwrap_or(false);
    if !closed || !core.claim(Activity::Switching { slow: false }) {
        return;
    }
    if let (Some(offer), Some(look)) = (fresh(&core), refresh(app).await)
        && look.state == SteamState::Closed
        && let Some(install) = look.install
    {
        core.lock().memory.offer = None;
        core.save_memory();
        if look.current == Some(offer.from) {
            switch_closed_steam(app, install, offer.cell).await;
        }
    }
    release(app);
}

async fn switch_closed_steam(app: &AppHandle, install: Install, cell: u32) {
    let changed = spawn_blocking(move || steam::change(&install, Change::Region(cell))).await;
    let notice = match changed {
        Ok(Ok(())) => format!(
            "Steam was closed, so Download Region switched it to {}. Steam uses it when it starts.",
            label(cell)
        ),
        Ok(Err(e)) => sentence(&e.to_string()),
        Err(_) => {
            "Download Region could not switch Steam's region. It tries again after the next check."
                .to_owned()
        }
    };
    core_of(app).lock().notice = Some(notice);
    refresh(app).await;
}

pub async fn switch_now(app: &AppHandle) {
    let core = core_of(app);
    if !core.claim(Activity::Switching { slow: false }) {
        return;
    }
    let Some(offer) = core.lock().memory.offer else {
        release(app);
        return;
    };
    publish(app);
    let handle = app.clone();
    let switched = spawn_blocking(move || {
        let install = Install::locate()
            .ok_or_else(|| "Steam was not found on this PC, so nothing changed.".to_owned())?;
        steam::restart_with(&install, Change::Region(offer.cell), || {
            core_of(&handle).lock().activity = Activity::Switching { slow: true };
            publish(&handle);
        })
        .map_err(|e| sentence(&e.to_string()))
    })
    .await;
    let notice = match switched {
        Ok(Ok(())) => {
            core.lock().memory.offer = None;
            format!("Steam reopened with {}.", label(offer.cell))
        }
        Ok(Err(message)) => message,
        Err(_) => "Download Region could not switch Steam's region. Try again.".to_owned(),
    };
    core.lock().notice = Some(notice);
    core.save_memory();
    refresh(app).await;
    release(app);
}

// Quitting while Steam is closed for a switch would leave it closed, so Quit waits for the switch
// to finish and reopen Steam.
pub fn quit(app: &AppHandle) {
    let core = core_of(app);
    let switching = {
        let mut inner = core.lock();
        let switching = matches!(inner.activity, Activity::Switching { .. });
        if switching {
            inner.quit_when_idle = true;
            inner.notice = Some("Download Region quits once Steam has reopened.".to_owned());
        }
        switching
    };
    if switching {
        publish(app);
    } else {
        app.exit(0);
    }
}

fn release(app: &AppHandle) {
    let core = core_of(app);
    let quit = {
        let mut inner = core.lock();
        inner.activity = Activity::Idle;
        inner.quit_when_idle
    };
    if quit {
        app.exit(0);
    } else {
        publish(app);
    }
}

pub fn not_now(app: &AppHandle) {
    let core = core_of(app);
    if let Some(offer) = core.lock().memory.offer.as_mut() {
        offer.deferred_at = Some(now());
    }
    core.save_memory();
    publish(app);
}

fn sentence(message: &str) -> String {
    let mut chars = message.chars();
    let mut out: String = chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    });
    if !out.ends_with('.') {
        out.push('.');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turns_engine_errors_into_sentences() {
        assert_eq!(
            sentence("could not read or write Steam's config.vdf: Access is denied"),
            "Could not read or write Steam's config.vdf: Access is denied."
        );
        assert_eq!(sentence("A game is running."), "A game is running.");
    }
}
