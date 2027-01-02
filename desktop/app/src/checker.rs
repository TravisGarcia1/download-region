use std::sync::Arc;
use std::time::Duration;

use downloadregion_engine::config::{self, Change};
use downloadregion_engine::measure::{HEAVY, QUICK};
use downloadregion_engine::policy::{self, Action, SteamState};
use downloadregion_engine::steam::{self, Install};
use downloadregion_engine::survey::{RegionResult, Round, survey};
use downloadregion_engine::{content_log, http_client};
use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Emitter, Manager};

use crate::TRAY;
use crate::core::{Activity, Core, Original, Steam, label, now};
use crate::memory::{self, Check, Row};
use crate::network;
use crate::plan;
use crate::settings::WhenFaster;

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
    original: Option<Original>,
}

fn look() -> Look {
    let Some(install) = Install::locate() else {
        return Look {
            install: None,
            state: SteamState::Closed,
            current: None,
            original: None,
        };
    };
    let setting = config::read(&install.config()).unwrap_or_default();
    let log = content_log::read(&install.content_log()).ok();
    let state = steam::is_running().map_or(SteamState::Unknown, |running| {
        policy::steam_state(running, log.as_ref())
    });
    let original = config::original(&install.config())
        .ok()
        .filter(|&cell| cell != setting.chosen)
        .map(Original);
    let current = setting
        .chosen
        .or(log.as_ref().and_then(|log| log.cell))
        .or(setting.steam_pick);
    Look {
        install: Some(install),
        state,
        current,
        original,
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
        inner.original = look.original;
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
                    .is_some_and(|offer| plan::can_wait_for_steam_to_close(&offer, now()))
        };
        if waiting {
            switch_if_steam_closed(&app).await;
        }
    }
}

async fn check(app: &AppHandle, manual: bool) {
    let core = core_of(app);
    let checking = Activity::Checking {
        round: Round::Short,
        done: 0,
        total: 0,
        testing: None,
        rows: Vec::new(),
    };
    if !core.claim(checking) {
        if !manual {
            core.lock().retry_at = Some(now() + plan::BUSY_RETRY);
        }
        return;
    }
    if let Some((install, look)) = ready(app, manual).await {
        let results = measure(app, look.current).await;
        if results.iter().any(|r| r.ping.is_some()) {
            conclude(app, install, &look, &results).await;
        } else {
            retry_when_online(&core);
        }
    }
    release(app);
}

// A check often comes due while the PC wakes up, before it is back online. That says nothing about
// the regions, so the last results and the offer stay.
fn retry_when_online(core: &Core) {
    let mut inner = core.lock();
    inner.notice =
        Some("No region responded. Check your internet connection, then check again.".to_owned());
    inner.retry_at = Some(now() + plan::BUSY_RETRY);
}

async fn ready(app: &AppHandle, manual: bool) -> Option<(Install, Look)> {
    let core = core_of(app);
    let mut look = refresh(app).await?;
    let Some(install) = look.install.take() else {
        let mut inner = core.lock();
        inner.notice = Some("Download Region looks for Steam again in 15 minutes.".to_owned());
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
    if !manual && spawn_blocking(network::metered).await.unwrap_or(false) {
        let mut inner = core.lock();
        inner.notice = Some(
            "Windows marks this connection as metered, so automatic checks wait. Check now still works."
                .to_owned(),
        );
        inner.retry_at = Some(now() + plan::BUSY_RETRY);
        return None;
    }
    Some((install, look))
}

async fn measure(app: &AppHandle, current: Option<u32>) -> Vec<RegionResult> {
    let core = core_of(app);
    let budget = {
        let mut inner = core.lock();
        inner.notice = None;
        inner.retry_at = None;
        if inner.settings.heavier_test {
            HEAVY
        } else {
            QUICK
        }
    };
    publish(app);
    let Ok(client) = http_client() else {
        return Vec::new();
    };
    survey(&client, current, budget, SPEED_TESTS, |step| {
        if let Activity::Checking {
            round,
            done,
            total,
            testing,
            rows,
        } = &mut core.lock().activity
        {
            *round = step.round;
            *done = step.done;
            *total = step.total;
            *testing = (!step.finished).then_some(step.region.cell);
            if step.finished {
                rows.retain(|row| row.cell != step.region.cell);
                rows.push(Row::new(step.region, step.round));
            }
        }
        publish(app);
    })
    .await
}

async fn conclude(app: &AppHandle, install: Install, look: &Look, results: &[RegionResult]) {
    let core = core_of(app);
    let after = refresh(app).await;
    // Someone who picked another region in Steam during the check keeps it.
    let action = match (look.current, after) {
        (Some(current), Some(after)) if after.current == Some(current) => {
            policy::decide(current, results, after.state)
        }
        _ => Action::Keep,
    };
    let at = now();
    let mut announce = None;
    let mut apply = None;
    {
        let mut inner = core.lock();
        let when_faster = inner.settings.when_faster;
        let action = match (when_faster, action) {
            (WhenFaster::ShowOnly, Action::Apply(cell)) => Action::Offer(cell),
            (_, action) => action,
        };
        inner.memory.last = Some(Check {
            at,
            current: look.current,
            best: policy::recommended(look.current, results),
            rows: memory::rows(results),
            during_download: look.state == SteamState::Downloading,
        });
        if results.iter().all(|r| r.speed.is_none()) {
            inner.notice = Some(
                "No download finished, so there are no speeds to compare. Download Region tries again at the next check."
                    .to_owned(),
            );
        }
        let previous = inner.memory.offer;
        inner.memory.offer = match (action, look.current) {
            (Action::Offer(cell), Some(from)) => {
                let mut offer = plan::offer(previous.as_ref(), cell, from, at);
                if when_faster == WhenFaster::SwitchQuietly {
                    offer.deferred_at.get_or_insert(at);
                }
                if when_faster == WhenFaster::SwitchOrAsk
                    && plan::announce(previous.as_ref(), &offer)
                {
                    announce = Some(offer);
                }
                Some(offer)
            }
            (Action::Mention(cell), Some(from)) => Some(plan::mention(cell, from, at)),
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
            .filter(|offer| plan::can_wait_for_steam_to_close(offer, now()))
    };
    if fresh(&core).is_none() || core.lock().settings.when_faster == WhenFaster::ShowOnly {
        return;
    }
    let closed = spawn_blocking(|| steam::is_running().is_ok_and(|running| !running))
        .await
        .unwrap_or(false);
    if !closed || !core.claim(Activity::Switching { slow: false }) {
        return;
    }
    // Taken out while this runs, so the window never offers a restart of a Steam that is closed.
    let taken = core.lock().memory.offer.take();
    let closed_install = refresh(app)
        .await
        .filter(|look| look.state == SteamState::Closed)
        .and_then(|look| Some((look.install?, look.current)));
    match (
        taken.filter(|offer| plan::can_wait_for_steam_to_close(offer, now())),
        closed_install,
    ) {
        (Some(offer), Some((install, current))) => {
            core.save_memory();
            if current == Some(offer.from) {
                switch_closed_steam(app, install, offer.cell).await;
            }
        }
        _ => core.lock().memory.offer = taken,
    }
    release(app);
}

async fn switch_closed_steam(app: &AppHandle, install: Install, cell: u32) {
    let changed = spawn_blocking(move || steam::change(&install, Change::Region(cell))).await;
    let notice = match changed {
        Ok(Ok(())) => format!(
            "Switched Steam to {} while it was closed. Steam uses it the next time it starts.",
            label(cell)
        ),
        Ok(Err(e)) => sentence(&e.to_string()),
        Err(_) => {
            "Download Region couldn't switch Steam's region. It tries again after the next check."
                .to_owned()
        }
    };
    core_of(app).lock().notice = Some(notice);
    refresh(app).await;
}

pub async fn switch_now(app: &AppHandle) {
    let core = core_of(app);
    refresh(app).await;
    let Some(offer) = core.lock().standing_offer() else {
        return;
    };
    if !core.claim(Activity::Switching { slow: false }) {
        return;
    }
    let name = label(offer.cell);
    let restarted = restart(app, Change::Region(offer.cell)).await;
    {
        let mut inner = core.lock();
        if restarted.is_ok() {
            inner.memory.offer = None;
        }
        inner.notice = Some(match restarted {
            Ok(Restart::Reopened) => format!("Switched to {name}. Steam has restarted."),
            Ok(Restart::WasClosed) => {
                format!("Switched to {name}. Steam uses it the next time it starts.")
            }
            Err(message) => message,
        });
    }
    core.save_memory();
    refresh(app).await;
    release(app);
}

pub async fn restore_original(app: &AppHandle) {
    let core = core_of(app);
    if !core.claim(Activity::Switching { slow: false }) {
        return;
    }
    let Some(original) = core.lock().original else {
        release(app);
        return;
    };
    let notice = match (restart(app, Change::Original).await, original) {
        (Err(message), _) => message,
        (Ok(Restart::Reopened), Original(Some(cell))) => {
            format!("Restored {}. Steam has restarted.", label(cell))
        }
        (Ok(Restart::WasClosed), Original(Some(cell))) => {
            format!(
                "Restored {}. Steam uses it the next time it starts.",
                label(cell)
            )
        }
        (Ok(Restart::Reopened), Original(None)) => {
            "Steam picks the region itself again. Steam has restarted.".to_owned()
        }
        (Ok(Restart::WasClosed), Original(None)) => {
            "Steam picks the region itself again from its next start.".to_owned()
        }
    };
    core.lock().notice = Some(notice);
    refresh(app).await;
    release(app);
}

enum Restart {
    Reopened,
    WasClosed,
}

// Steam reads the region only when it starts, so a change while Steam is open restarts it. The
// engine refuses during a game and when it cannot tell whether one is running.
async fn restart(app: &AppHandle, change: Change) -> Result<Restart, String> {
    let was_closed = core_of(app).lock().steam == Steam::Closed;
    publish(app);
    let handle = app.clone();
    spawn_blocking(move || {
        let install = Install::locate()
            .ok_or_else(|| "Download Region can't find Steam, so nothing changed.".to_owned())?;
        steam::restart_with(&install, change, || {
            core_of(&handle).lock().activity = Activity::Switching { slow: true };
            publish(&handle);
        })
        .map_err(|e| sentence(&e.to_string()))
    })
    .await
    .unwrap_or_else(
        |_| Err("Download Region couldn't change Steam's region. Try again.".to_owned()),
    )
    .map(|()| {
        if was_closed {
            Restart::WasClosed
        } else {
            Restart::Reopened
        }
    })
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
            inner.notice = Some("Download Region quits after Steam reopens.".to_owned());
        }
        switching
    };
    if switching {
        publish(app);
    } else {
        app.exit(0);
    }
}

pub fn release(app: &AppHandle) {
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
