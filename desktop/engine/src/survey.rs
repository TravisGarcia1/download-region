use std::time::Duration;

use reqwest::Client;
use tokio::task::JoinSet;

use crate::catalog::catalog;
use crate::directory;
use crate::measure::{self, Budget, Speed};

const HOSTS_PER_REGION: usize = 4;

#[derive(Debug, Clone, PartialEq)]
pub struct RegionResult {
    pub cell: u32,
    pub name: String,
    pub hosts: Vec<String>,
    pub ping: Option<Duration>,
    pub speed: Option<Speed>,
}

// Pings every region, then downloads from the closest few plus the one Steam uses now, so a
// switch is always judged against a fresh reading of the current region.
pub async fn survey(
    client: &Client,
    current: Option<u32>,
    budget: Budget,
    speed_tests: usize,
    mut on_speed: impl FnMut(&RegionResult, usize, usize),
) -> Vec<RegionResult> {
    let mut cells: Vec<(u32, String)> = catalog()
        .regions
        .iter()
        .map(|r| (r.cell, r.name.clone()))
        .collect();
    if let Some(cell) = current.filter(|c| cells.iter().all(|(known, _)| known != c)) {
        cells.push((cell, format!("Steam's own pick (cell {cell})")));
    }
    let mut results = locate(client, cells).await;
    let mut order: Vec<usize> = (0..results.len())
        .filter(|&i| results[i].ping.is_some())
        .collect();
    order.sort_by_key(|&i| results[i].ping);
    order.truncate(speed_tests);
    if let Some(i) = results
        .iter()
        .position(|r| Some(r.cell) == current && r.ping.is_some())
        && !order.contains(&i)
    {
        order.insert(0, i);
    }
    let total = order.len();
    for (done, i) in order.into_iter().enumerate() {
        let result = &mut results[i];
        result.speed = measure::speed(client, &result.hosts, budget).await;
        on_speed(result, done + 1, total);
    }
    results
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
