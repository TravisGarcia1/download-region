use std::time::Duration;

use crate::content_log::LogSummary;
use crate::survey::RegionResult;

// Back-to-back runs on one line differ by up to about 25% (measured for the website on
// 2026-12-17), so close speeds count as a tie and a switch needs a clear gain.
const SPEED_TIE: f64 = 0.9;
const PING_TIE: Duration = Duration::from_millis(5);
const SWITCH_GAIN: f64 = 1.2;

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
    Mention(u32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Stay,
    // The named region came out on top, by too little to be worth a switch.
    StayDespite(u32),
    Switch(u32),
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

pub fn ranked<'a>(results: impl IntoIterator<Item = &'a RegionResult>) -> Vec<&'a RegionResult> {
    let mut order: Vec<&RegionResult> = results.into_iter().collect();
    order.sort_by_key(|r| (r.ping.is_none(), r.ping));
    order.sort_by(|a, b| speed_of(b).total_cmp(&speed_of(a)));
    if let Some(i) = winner(&order) {
        order[..=i].rotate_right(1);
    }
    order
}

// Among regions about as fast as the fastest, a clearly quicker answer wins. Response times a few
// milliseconds apart say nothing, so there the faster download wins.
fn winner(fastest_first: &[&RegionResult]) -> Option<usize> {
    let top = fastest_first.first()?.speed?.mbps;
    let tied = || {
        fastest_first
            .iter()
            .take_while(|r| speed_of(r) >= top * SPEED_TIE)
    };
    let quickest = tied().filter_map(|r| r.ping).min()?;
    tied().position(|r| r.ping.is_some_and(|ping| ping <= quickest + PING_TIE))
}

pub fn verdict(current: u32, results: &[RegionResult]) -> Verdict {
    let Some((here, now)) = results
        .iter()
        .find(|r| r.cell == current)
        .and_then(|r| Some((r, r.speed?)))
    else {
        return Verdict::Stay;
    };
    // A capped reading counts the ramp-up, which costs a farther region more, and an uncapped one
    // leaves it out. Only a capped region that is no closer can't look faster than it is.
    let comparable = |r: &&RegionResult| {
        !now.capped || (r.speed.is_some_and(|s| s.capped) && r.ping >= here.ping)
    };
    match ranked(results.iter().filter(comparable)).first() {
        Some(best) if best.cell == current => Verdict::Stay,
        Some(best) if speed_of(best) >= now.mbps * SWITCH_GAIN => Verdict::Switch(best.cell),
        Some(best) => Verdict::StayDespite(best.cell),
        None => Verdict::Stay,
    }
}

// The region to recommend: a small gain is no reason to leave the one Steam uses.
pub fn recommended(current: Option<u32>, results: &[RegionResult]) -> Option<u32> {
    let order = ranked(results);
    let tested = |cell: &u32| order.iter().any(|r| r.cell == *cell && r.speed.is_some());
    let Some(current) = current.filter(tested) else {
        return order.first().filter(|r| r.speed.is_some()).map(|r| r.cell);
    };
    Some(match verdict(current, results) {
        Verdict::Switch(best) => best,
        Verdict::Stay | Verdict::StayDespite(_) => current,
    })
}

// Steam reads the region only when it starts, so a switch while it runs means a restart. That
// is the user's call: switch silently only while Steam is closed, offer otherwise, and never
// interrupt a game.
pub fn decide(current: u32, results: &[RegionResult], state: SteamState) -> Action {
    match (verdict(current, results), state) {
        (Verdict::Stay, _) | (Verdict::Switch(_), SteamState::Playing | SteamState::Unknown) => {
            Action::Keep
        }
        (Verdict::StayDespite(best), _) => Action::Mention(best),
        (Verdict::Switch(best), SteamState::Closed) => Action::Apply(best),
        (Verdict::Switch(best), SteamState::Idle | SteamState::Downloading) => Action::Offer(best),
    }
}

fn speed_of(result: &RegionResult) -> f64 {
    result.speed.map_or(0.0, |s| s.mbps)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::measure::Speed;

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
    fn ties_with_near_equal_response_times_go_to_the_faster_region() {
        let results = [
            region(1, 40, Some(180.0)),
            region(65, 43, Some(190.0)),
            region(31, 60, Some(198.0)),
        ];
        assert_eq!(cells(&ranked(&results)), [65, 31, 1]);
    }

    #[test]
    fn regions_without_a_speed_come_last_in_ping_order() {
        let results = [
            region(4, 90, None),
            region(5, 5, None),
            region(1, 10, Some(90.0)),
        ];
        assert_eq!(cells(&ranked(&results)), [1, 5, 4]);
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
        let results = [region(1, 10, Some(200.0)), region(31, 50, Some(235.0))];
        assert_eq!(decide(1, &results, SteamState::Closed), Action::Mention(31));
        assert_eq!(recommended(Some(1), &results), Some(1));
        assert_eq!(decide(31, &results, SteamState::Closed), Action::Keep);
    }

    #[test]
    fn recommends_the_best_region_when_it_is_clearly_faster_or_the_current_one_has_no_speed() {
        let results = [
            region(1, 10, Some(90.0)),
            region(31, 50, Some(240.0)),
            region(5, 5, None),
        ];
        assert_eq!(recommended(Some(1), &results), Some(31));
        assert_eq!(recommended(Some(5), &results), Some(31));
        assert_eq!(recommended(None, &results), Some(31));
        assert_eq!(recommended(None, &results[2..]), None);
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
        let close = [capped(1, 10, 150.0), capped(31, 50, 175.0)];
        assert_eq!(decide(1, &close, SteamState::Closed), Action::Mention(31));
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
