use crate::memory::Offer;
use crate::settings::Schedule;

const STARTUP_DELAY: u64 = 2 * 60;
const FIRST_CHECK_DELAY: u64 = 10 * 60;
pub const BUSY_RETRY: u64 = 15 * 60;
const OFFER_FRESH: u64 = 12 * 3600;
const QUIET_AFTER_NOT_NOW: u64 = 24 * 3600;

// A check right at sign-in would compete with everything else starting up, and the first check
// waits a few minutes so a new user sees what the app does before it downloads anything.
pub fn next_check(schedule: Schedule, last: Option<u64>, launched: u64) -> Option<u64> {
    let interval = schedule.interval()?.as_secs();
    Some(match last {
        Some(at) => (at + interval).max(launched + STARTUP_DELAY),
        None => launched + FIRST_CHECK_DELAY,
    })
}

pub fn offer(previous: Option<&Offer>, cell: u32, from: u32, now: u64) -> Offer {
    let deferred_at = previous
        .filter(|p| p.cell == cell)
        .and_then(|p| p.deferred_at)
        .filter(|&at| now.saturating_sub(at) < QUIET_AFTER_NOT_NOW);
    Offer {
        cell,
        from,
        at: now,
        deferred_at,
        small: false,
    }
}

pub fn mention(cell: u32, from: u32, now: u64) -> Offer {
    Offer {
        small: true,
        ..offer(None, cell, from, now)
    }
}

pub fn announce(previous: Option<&Offer>, next: &Offer) -> bool {
    next.deferred_at.is_none() && previous.is_none_or(|p| p.small || p.cell != next.cell)
}

// Steam reads the region when it starts, so a measured win can wait for Steam to close. An old
// reading says little about now, so it expires.
pub fn still_fresh(offer: &Offer, now: u64) -> bool {
    now.saturating_sub(offer.at) < OFFER_FRESH
}

pub fn can_wait_for_steam_to_close(offer: &Offer, now: u64) -> bool {
    !offer.small && still_fresh(offer, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAUNCH: u64 = 1_800_000_000;

    #[test]
    fn plans_checks_from_the_last_one() {
        let six_hours = 6 * 3600;
        assert_eq!(
            next_check(Schedule::Every6Hours, None, LAUNCH),
            Some(LAUNCH + 600)
        );
        assert_eq!(
            next_check(Schedule::Every6Hours, Some(LAUNCH - 3600), LAUNCH),
            Some(LAUNCH - 3600 + six_hours)
        );
        assert_eq!(
            next_check(Schedule::Every6Hours, Some(LAUNCH - 2 * six_hours), LAUNCH),
            Some(LAUNCH + 120)
        );
        assert_eq!(next_check(Schedule::Manual, None, LAUNCH), None);
    }

    #[test]
    fn announces_a_new_region_once() {
        let first = offer(None, 31, 1, LAUNCH);
        assert!(announce(None, &first));
        let again = offer(Some(&first), 31, 1, LAUNCH + 3600);
        assert!(!announce(Some(&first), &again));
        let other = offer(Some(&again), 4, 1, LAUNCH + 7200);
        assert!(announce(Some(&again), &other));
        assert!(announce(Some(&mention(31, 1, LAUNCH)), &first));
    }

    #[test]
    fn stays_quiet_for_a_day_after_not_now() {
        let mut declined = offer(None, 31, 1, LAUNCH);
        declined.deferred_at = Some(LAUNCH);
        let same = offer(Some(&declined), 31, 1, LAUNCH + 3600);
        assert_eq!(same.deferred_at, Some(LAUNCH));
        assert!(!announce(Some(&declined), &same));
        let next_day = offer(Some(&declined), 31, 1, LAUNCH + 25 * 3600);
        assert_eq!(next_day.deferred_at, None);
        let different = offer(Some(&declined), 4, 1, LAUNCH + 3600);
        assert_eq!(different.deferred_at, None);
    }

    #[test]
    fn an_old_offer_expires() {
        let made = offer(None, 31, 1, LAUNCH);
        assert!(still_fresh(&made, LAUNCH + 11 * 3600));
        assert!(!still_fresh(&made, LAUNCH + 13 * 3600));
    }

    #[test]
    fn a_small_gain_never_switches_by_itself() {
        assert!(can_wait_for_steam_to_close(
            &offer(None, 31, 1, LAUNCH),
            LAUNCH
        ));
        assert!(!can_wait_for_steam_to_close(
            &mention(31, 1, LAUNCH),
            LAUNCH
        ));
    }
}
