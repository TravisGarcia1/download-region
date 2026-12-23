use std::cmp::Ordering;

use crate::content_log::LogSummary;
use crate::measure::Speed;
use crate::survey::RegionResult;

// Back-to-back runs on one line differ by up to about 25% (measured for the website on
// 2026-12-17), so speeds within 15% count as a tie and a switch needs a clear 25% gain.
pub const SPEED_TIE: f64 = 0.85;
const SWITCH_GAIN: f64 = 1.25;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SteamState {
    Closed,
    Idle,
    Downloading,
    Playing,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Keep,
    Apply(u32),
    Offer(u32),
}

// Without Steam's log there is no telling whether a game runs, so an unreadable log while
// Steam is open counts as unknown and nothing restarts Steam.
pub fn steam_state(running: bool, log: Option<&LogSummary>) -> SteamState {
    match (running, log) {
        (false, _) => SteamState::Closed,
        (true, None) => SteamState::Unknown,
        (true, Some(log)) if log.game_running => SteamState::Playing,
        (true, Some(log)) if log.downloading() => SteamState::Downloading,
        (true, Some(_)) => SteamState::Idle,
    }
}

pub fn ranked(results: &[RegionResult]) -> Vec<&RegionResult> {
    let top = results
        .iter()
        .filter_map(|r| r.speed)
        .map(|s| s.mbps)
        .fold(0.0, f64::max);
    let near = |r: &RegionResult| r.speed.is_some_and(|s| s.mbps >= top * SPEED_TIE);
    let by_ping = |a: &&RegionResult, b: &&RegionResult| match (a.ping, b.ping) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    let mut ties: Vec<&RegionResult> = results.iter().filter(|r| near(r)).collect();
    ties.sort_by(by_ping);
    let mut slower: Vec<&RegionResult> = results
        .iter()
        .filter(|r| r.speed.is_some() && !near(r))
        .collect();
    slower.sort_by(|a, b| speed_of(b).total_cmp(&speed_of(a)));
    let mut untested: Vec<&RegionResult> = results.iter().filter(|r| r.speed.is_none()).collect();
    untested.sort_by(by_ping);
    ties.into_iter().chain(slower).chain(untested).collect()
}

// Steam reads the region only when it starts, so a switch while it runs means a restart. That
// is the user's call: switch silently only while Steam is closed, offer otherwise, and never
// interrupt a game.
pub fn decide(current: u32, results: &[RegionResult], state: SteamState) -> Action {
    let Some((here, now)) = results
        .iter()
        .find(|r| r.cell == current)
        .and_then(|r| Some((r, r.speed?)))
    else {
        return Action::Keep;
    };
    // A capped reading counts the ramp-up, which costs a farther region more, and an uncapped one
    // leaves it out. Only a capped region that is no closer can't look faster than it is.
    let comparable = |r: &RegionResult, s: Speed| !now.capped || (s.capped && r.ping >= here.ping);
    let Some((best, speed)) = ranked(results)
        .into_iter()
        .find_map(|r| r.speed.filter(|&s| comparable(r, s)).map(|s| (r.cell, s)))
    else {
        return Action::Keep;
    };
    if best == current || speed.mbps < now.mbps * SWITCH_GAIN {
        return Action::Keep;
    }
    match state {
        SteamState::Closed => Action::Apply(best),
        SteamState::Idle | SteamState::Downloading => Action::Offer(best),
        SteamState::Playing | SteamState::Unknown => Action::Keep,
    }
}

fn speed_of(result: &RegionResult) -> f64 {
    result.speed.map_or(0.0, |s| s.mbps)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    fn region(cell: u32, ping_ms: u64, mbps: Option<f64>) -> RegionResult {
        RegionResult {
            cell,
            name: format!("cell {cell}"),
            hosts: Vec::new(),
            ping: Some(Duration::from_millis(ping_ms)),
            short: None,
            speed: mbps.map(|mbps| Speed {
                mbps,
                capped: false,
            }),
        }
    }

    fn capped(cell: u32, ping_ms: u64, mbps: f64) -> RegionResult {
        RegionResult {
            speed: Some(Speed { mbps, capped: true }),
            ..region(cell, ping_ms, None)
        }
    }

    fn cells(results: &[&RegionResult]) -> Vec<u32> {
        results.iter().map(|r| r.cell).collect()
    }

    #[test]
    fn ties_go_to_the_closer_region() {
        let results = [
            region(1, 10, Some(200.0)),
            region(31, 50, Some(220.0)),
            region(4, 90, Some(100.0)),
        ];
        assert_eq!(cells(&ranked(&results)), [1, 31, 4]);
    }

    #[test]
    fn a_clearly_faster_far_region_wins() {
        let results = [
            region(1, 10, Some(90.0)),
            region(31, 50, Some(240.0)),
            region(5, 5, None),
        ];
        assert_eq!(cells(&ranked(&results)), [31, 1, 5]);
    }

    #[test]
    fn ranks_readings_that_hit_the_data_limit_by_their_speed() {
        let results = [
            capped(1, 10, 142.0),
            capped(65, 30, 190.0),
            capped(31, 50, 203.0),
        ];
        assert_eq!(cells(&ranked(&results)), [65, 31, 1]);
    }

    #[test]
    fn switches_silently_only_while_steam_is_closed() {
        let results = [region(1, 10, Some(90.0)), region(31, 50, Some(240.0))];
        assert_eq!(decide(1, &results, SteamState::Closed), Action::Apply(31));
        assert_eq!(decide(1, &results, SteamState::Idle), Action::Offer(31));
        assert_eq!(
            decide(1, &results, SteamState::Downloading),
            Action::Offer(31)
        );
        assert_eq!(decide(1, &results, SteamState::Playing), Action::Keep);
        assert_eq!(decide(1, &results, SteamState::Unknown), Action::Keep);
    }

    #[test]
    fn switches_past_a_closer_capped_region_to_a_clearly_faster_one() {
        let results = [
            region(1, 10, Some(120.0)),
            capped(65, 30, 142.0),
            capped(31, 50, 203.0),
        ];
        assert_eq!(decide(1, &results, SteamState::Closed), Action::Apply(31));
        assert_eq!(decide(1, &results, SteamState::Idle), Action::Offer(31));
    }

    #[test]
    fn keeps_the_region_without_a_clear_gain() {
        let results = [region(1, 10, Some(200.0)), region(31, 50, Some(240.0))];
        assert_eq!(decide(1, &results, SteamState::Closed), Action::Keep);
        assert_eq!(decide(31, &results, SteamState::Closed), Action::Keep);
    }

    #[test]
    fn keeps_the_region_when_its_own_reading_is_missing() {
        let results = [region(1, 10, None), region(31, 50, Some(240.0))];
        assert_eq!(decide(1, &results, SteamState::Closed), Action::Keep);
    }

    #[test]
    fn leaves_a_capped_region_only_for_a_clearly_faster_capped_one() {
        let faster = [capped(1, 10, 150.0), capped(31, 50, 240.0)];
        assert_eq!(decide(1, &faster, SteamState::Closed), Action::Apply(31));
        assert_eq!(decide(1, &faster, SteamState::Idle), Action::Offer(31));
        let close = [capped(1, 10, 150.0), capped(31, 50, 185.0)];
        assert_eq!(decide(1, &close, SteamState::Closed), Action::Keep);
        let uncapped = [capped(1, 10, 150.0), region(31, 50, Some(240.0))];
        assert_eq!(decide(1, &uncapped, SteamState::Closed), Action::Keep);
    }

    #[test]
    fn reads_steam_state_from_process_and_log() {
        let mut log = LogSummary {
            download_mbps: Some(120.0),
            ..LogSummary::default()
        };
        assert_eq!(steam_state(false, Some(&log)), SteamState::Closed);
        assert_eq!(steam_state(false, None), SteamState::Closed);
        assert_eq!(steam_state(true, Some(&log)), SteamState::Downloading);
        log.game_running = true;
        assert_eq!(steam_state(true, Some(&log)), SteamState::Playing);
        assert_eq!(
            steam_state(true, Some(&LogSummary::default())),
            SteamState::Idle
        );
        assert_eq!(steam_state(true, None), SteamState::Unknown);
    }

    #[test]
    fn keeps_a_capped_region_when_the_faster_one_is_closer() {
        let results = [capped(1, 10, 240.0), capped(31, 50, 150.0)];
        assert_eq!(decide(31, &results, SteamState::Closed), Action::Keep);
    }

    #[test]
    fn looks_past_regions_it_cannot_compare() {
        let results = [
            region(1, 10, Some(230.0)),
            capped(65, 24, 200.0),
            capped(31, 50, 260.0),
        ];
        assert_eq!(decide(65, &results, SteamState::Closed), Action::Apply(31));
    }
}
