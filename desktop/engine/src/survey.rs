use std::time::Duration;

use reqwest::Client;
use serde::Serialize;
use tokio::task::JoinSet;

use crate::catalog::{catalog, region_label};
use crate::directory;
use crate::measure::{self, Budget, SHORT, Speed};

const HOSTS_PER_REGION: usize = 4;
const SHORT_TIE: f64 = 0.85;

#[derive(Debug, Clone, PartialEq)]
pub struct RegionResult {
    pub cell: u32,
    pub name: String,
    pub hosts: Vec<String>,
    pub ping: Option<Duration>,
    pub short: Option<Speed>,
    pub speed: Option<Speed>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Round {
    Short,
    Full,
}

pub struct Progress<'a> {
    pub round: Round,
    pub done: usize,
    pub total: usize,
    pub region: &'a RegionResult,
    // False while the region's download is about to start, true once it ended.
    pub finished: bool,
}

// Pings every region and gives each a short download, then runs the full test on the fastest
// few plus the one Steam uses now, so a switch is always judged against a fresh reading of the
// current region.
pub async fn survey(
    client: &Client,
    current: Option<u32>,
    budget: Budget,
    speed_tests: usize,
    mut on_progress: impl FnMut(Progress),
) -> Vec<RegionResult> {
    let mut cells: Vec<(u32, String)> = catalog()
        .regions
        .iter()
        .map(|r| (r.cell, r.name.clone()))
        .collect();
    if let Some(cell) = current.filter(|c| cells.iter().all(|(known, _)| known != c)) {
        cells.push((cell, region_label(cell)));
    }
    let mut results = locate(client, cells).await;
    let mut answered: Vec<usize> = (0..results.len())
        .filter(|&i| results[i].ping.is_some())
        .collect();
    answered.sort_by_key(|&i| results[i].ping);
    run(
        client,
        &mut results,
        &answered,
        (Round::Short, SHORT),
        &mut on_progress,
    )
    .await;
    let order = full_test_order(&results, answered, current, speed_tests);
    run(
        client,
        &mut results,
        &order,
        (Round::Full, budget),
        &mut on_progress,
    )
    .await;
    results
}

async fn run(
    client: &Client,
    results: &mut [RegionResult],
    order: &[usize],
    (round, budget): (Round, Budget),
    on_progress: &mut impl FnMut(Progress),
) {
    let total = order.len();
    for (done, &i) in order.iter().enumerate() {
        let region = &mut results[i];
        on_progress(Progress {
            round,
            done,
            total,
            region,
            finished: false,
        });
        let speed = measure::speed(client, &region.hosts, budget).await;
        match round {
            Round::Short => region.short = speed,
            Round::Full => region.speed = speed,
        }
        on_progress(Progress {
            round,
            done: done + 1,
            total,
            region,
            finished: true,
        });
    }
}

// On a line every region can fill, short downloads all read about the same and the top few
// would be down to chance. Near-equal ones go to the quicker answer.
// `answered` comes in ping order.
fn full_test_order(
    results: &[RegionResult],
    answered: Vec<usize>,
    current: Option<u32>,
    speed_tests: usize,
) -> Vec<usize> {
    let short_mbps = |i: usize| results[i].short.map_or(0.0, |s| s.mbps);
    let sampled: Vec<usize> = answered
        .into_iter()
        .filter(|&i| results[i].short.is_some())
        .collect();
    let top = sampled.iter().map(|&i| short_mbps(i)).fold(0.0, f64::max);
    let (mut order, mut slower): (Vec<usize>, Vec<usize>) = sampled
        .into_iter()
        .partition(|&i| short_mbps(i) >= top * SHORT_TIE);
    slower.sort_by(|&a, &b| short_mbps(b).total_cmp(&short_mbps(a)));
    order.extend(slower);
    order.truncate(speed_tests);
    if let Some(i) = results
        .iter()
        .position(|r| Some(r.cell) == current && r.ping.is_some())
        && !order.contains(&i)
    {
        order.insert(0, i);
    }
    order
}

async fn locate(client: &Client, cells: Vec<(u32, String)>) -> Vec<RegionResult> {
    let mut lookups = JoinSet::new();
    for (cell, name) in cells {
        let client = client.clone();
        lookups.spawn(async move {
            let hosts = match directory::fetch(&client, cell).await {
                Ok(servers) => directory::preferred_hosts(&servers, HOSTS_PER_REGION),
                Err(_) => Vec::new(),
            };
            let mut ping = None;
            for host in &hosts {
                ping = measure::ping(&client, host).await;
                if ping.is_some() {
                    break;
                }
            }
            RegionResult {
                cell,
                name,
                hosts,
                ping,
                short: None,
                speed: None,
            }
        });
    }
    let mut results = Vec::new();
    while let Some(found) = lookups.join_next().await {
        if let Ok(result) = found {
            results.push(result);
        }
    }
    results.sort_by_key(|r| r.cell);
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(cell: u32, ping_ms: Option<u64>, short_mbps: Option<f64>) -> RegionResult {
        RegionResult {
            cell,
            name: format!("cell {cell}"),
            hosts: Vec::new(),
            ping: ping_ms.map(Duration::from_millis),
            short: short_mbps.map(|mbps| Speed {
                mbps,
                capped: false,
            }),
            speed: None,
        }
    }

    fn cells(results: &[RegionResult], order: &[usize]) -> Vec<u32> {
        order.iter().map(|&i| results[i].cell).collect()
    }

    #[test]
    fn full_test_goes_to_the_fastest_short_downloads() {
        let results = vec![
            region(1, Some(10), Some(40.0)),
            region(2, Some(90), Some(120.0)),
            region(3, Some(30), Some(80.0)),
            region(4, Some(20), Some(60.0)),
        ];
        let order = full_test_order(&results, vec![0, 3, 2, 1], None, 3);
        assert_eq!(cells(&results, &order), vec![2, 3, 4]);
    }

    #[test]
    fn near_equal_short_downloads_go_to_the_quicker_answer() {
        let results = vec![
            region(1, Some(12), Some(48.0)),
            region(2, Some(30), Some(47.0)),
            region(3, Some(55), Some(50.0)),
            region(4, Some(120), Some(52.0)),
            region(5, Some(160), Some(51.0)),
        ];
        let order = full_test_order(&results, vec![0, 1, 2, 3, 4], None, 3);
        assert_eq!(cells(&results, &order), vec![1, 2, 3]);
    }

    #[test]
    fn equal_short_downloads_keep_the_quicker_answer_first() {
        let results = vec![
            region(1, Some(50), Some(100.0)),
            region(2, Some(10), Some(100.0)),
        ];
        let order = full_test_order(&results, vec![1, 0], None, 1);
        assert_eq!(cells(&results, &order), vec![2]);
    }

    #[test]
    fn current_region_always_gets_the_full_test() {
        let results = vec![
            region(1, Some(10), Some(200.0)),
            region(2, Some(20), Some(150.0)),
            region(3, Some(30), Some(20.0)),
        ];
        let order = full_test_order(&results, vec![0, 1, 2], Some(3), 2);
        assert_eq!(cells(&results, &order), vec![3, 1, 2]);
    }

    #[test]
    fn regions_without_a_short_download_are_left_out() {
        let results = vec![
            region(1, Some(10), None),
            region(2, None, None),
            region(3, Some(30), Some(20.0)),
        ];
        let order = full_test_order(&results, vec![0, 2], None, 3);
        assert_eq!(cells(&results, &order), vec![3]);
    }
}
