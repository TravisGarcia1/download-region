use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

pub use downloadregion_engine::catalog::region_label as label;
use downloadregion_engine::policy::SteamState;
use downloadregion_engine::survey::Round;
use serde::Serialize;
use tokio::sync::Notify;

use crate::memory::{Check, Memory, Offer, Row};
use crate::settings::Settings;
use crate::updates::Updates;
use crate::{plan, store};

pub struct Core {
    dir: PathBuf,
    pub launched: u64,
    inner: Mutex<Inner>,
    saving: Mutex<()>,
    pub check_now: Notify,
    pub replan: Notify,
}

pub struct Inner {
    pub settings: Settings,
    pub memory: Memory,
    pub steam: Steam,
    pub current: Option<u32>,
    pub activity: Activity,
    pub notice: Option<String>,
    pub retry_at: Option<u64>,
    pub quit_when_idle: bool,
    pub original: Option<Original>,
    pub updates: Updates,
}

// The region Steam had before this app's first change, while it differs from Steam's setting
// now. None inside means Steam had no region chosen and picked one itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Original(pub Option<u32>);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Steam {
    Missing,
    Closed,
    Idle,
    Downloading,
    Playing,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Activity {
    Idle,
    Checking {
        round: Round,
        done: usize,
        total: usize,
        testing: Option<u32>,
        rows: Vec<Row>,
    },
    Switching {
        slow: bool,
    },
    Updating,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    steam: Steam,
    current: Option<Region>,
    activity: Activity,
    last: Option<Check>,
    offer: Option<OfferView>,
    notice: Option<String>,
    next_check: Option<u64>,
    settings: Settings,
    original: Option<OriginalView>,
    updates: Updates,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OriginalView {
    region: Option<Region>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Region {
    cell: u32,
    name: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferView {
    to: Region,
    from: Region,
    at: u64,
    deferred: bool,
    small: bool,
}

impl Inner {
    // An offer compares two regions, so it holds only while Steam still uses the one it was
    // measured against. The user can pick another in Steam, or restore the original, at any time.
    // Partway through the switch itself Steam already has the new region.
    pub fn standing_offer(&self) -> Option<Offer> {
        let switching = matches!(self.activity, Activity::Switching { .. });
        self.memory.offer.filter(|offer| {
            plan::still_fresh(offer, now())
                && (self.current == Some(offer.from)
                    || switching && self.current == Some(offer.cell))
        })
    }
}

impl From<SteamState> for Steam {
    fn from(state: SteamState) -> Self {
        match state {
            SteamState::Closed => Self::Closed,
            SteamState::Idle => Self::Idle,
            SteamState::Downloading => Self::Downloading,
            SteamState::Playing => Self::Playing,
            SteamState::Unknown => Self::Unknown,
        }
    }
}

impl Core {
    pub fn load(dir: PathBuf) -> (Self, bool) {
        let first_run = !settings_path(&dir).exists();
        let inner = Inner {
            settings: store::load(&settings_path(&dir)),
            memory: store::load(&memory_path(&dir)),
            steam: Steam::Unknown,
            current: None,
            activity: Activity::Idle,
            notice: None,
            retry_at: None,
            quit_when_idle: false,
            original: None,
            updates: Updates::default(),
        };
        let core = Self {
            dir,
            launched: now(),
            inner: Mutex::new(inner),
            saving: Mutex::new(()),
            check_now: Notify::new(),
            replan: Notify::new(),
        };
        (core, first_run)
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    // Only one task acts on Steam or measures at a time. Claiming happens under the same lock as
    // the check, so two callers can never both win.
    pub fn claim(&self, activity: Activity) -> bool {
        let mut inner = self.lock();
        if inner.activity != Activity::Idle {
            return false;
        }
        inner.activity = activity;
        true
    }

    // Saves go one at a time and copy the state inside that turn, so a later state always lands
    // last.
    pub fn save_settings(&self) {
        let _saving = self.saving.lock().unwrap_or_else(PoisonError::into_inner);
        let settings = self.lock().settings.clone();
        let _ = store::save(&settings_path(&self.dir), &settings);
    }

    pub fn save_memory(&self) {
        let _saving = self.saving.lock().unwrap_or_else(PoisonError::into_inner);
        let memory = self.lock().memory.clone();
        let _ = store::save(&memory_path(&self.dir), &memory);
    }

    pub fn next_check(&self) -> Option<u64> {
        let inner = self.lock();
        let planned = plan::next_check(
            inner.settings.schedule,
            inner.memory.last.as_ref().map(|c| c.at),
            self.launched,
        )?;
        Some(inner.retry_at.unwrap_or(planned))
    }

    pub fn view(&self) -> View {
        let next_check = self.next_check();
        let inner = self.lock();
        let region = |cell: u32| Region {
            cell,
            name: label(cell),
        };
        View {
            steam: inner.steam,
            current: inner.current.map(region),
            activity: inner.activity.clone(),
            last: inner.memory.last.clone(),
            offer: inner.standing_offer().map(|o| OfferView {
                to: region(o.cell),
                from: region(o.from),
                at: o.at,
                deferred: o.deferred_at.is_some(),
                small: o.small,
            }),
            notice: inner.notice.clone(),
            next_check,
            settings: inner.settings.clone(),
            original: inner.original.map(|Original(cell)| OriginalView {
                region: cell.map(region),
            }),
            updates: inner.updates.clone(),
        }
    }

    pub fn tooltip(&self) -> String {
        let inner = self.lock();
        match (&inner.activity, inner.current) {
            (Activity::Checking { .. }, _) => "Download Region: checking regions".to_owned(),
            (_, Some(cell)) => format!("Download Region: Steam uses {}", label(cell)),
            (_, None) => "Download Region".to_owned(),
        }
    }
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn settings_path(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

fn memory_path(dir: &Path) -> PathBuf {
    dir.join("memory.json")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::Schedule;

    fn core() -> Core {
        Core::load(std::env::temp_dir().join("downloadregion-core-test-missing")).0
    }

    #[test]
    fn only_one_claim_wins_until_released() {
        let core = core();
        assert!(core.claim(Activity::Switching { slow: false }));
        assert!(!core.claim(Activity::Switching { slow: false }));
        core.lock().activity = Activity::Idle;
        assert!(core.claim(Activity::Switching { slow: false }));
    }

    #[test]
    fn an_offer_stands_only_while_steam_uses_the_region_it_was_measured_against() {
        let core = core();
        let mut inner = core.lock();
        inner.memory.offer = Some(plan::offer(None, 31, 1, now()));
        inner.current = Some(1);
        assert!(inner.standing_offer().is_some());
        inner.current = Some(31);
        assert!(inner.standing_offer().is_none());
        inner.activity = Activity::Switching { slow: false };
        assert!(inner.standing_offer().is_some());
        inner.current = Some(1);
        inner.memory.offer = Some(plan::offer(None, 31, 1, now() - 13 * 3600));
        assert!(inner.standing_offer().is_none());
    }

    #[test]
    fn a_retry_comes_before_the_schedule() {
        let core = core();
        core.lock().retry_at = Some(5);
        assert_eq!(core.next_check(), Some(5));
    }

    #[test]
    fn manual_never_checks_by_itself_even_after_a_retry() {
        let core = core();
        let mut inner = core.lock();
        inner.settings.schedule = Schedule::Manual;
        inner.retry_at = Some(5);
        drop(inner);
        assert_eq!(core.next_check(), None);
    }
}
