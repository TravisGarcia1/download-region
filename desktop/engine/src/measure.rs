use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::Relaxed};
use std::time::{Duration, Instant};

use reqwest::Client;
use tokio::task::JoinSet;
use tokio::time::timeout;

use crate::catalog::{Chunk, catalog};

#[derive(Debug, Clone, Copy)]
pub struct Budget {
    pub bytes: u64,
    pub max: Duration,
}

// Same sizes as the website's quick and heavier tests, so both read a line the same way.
pub const QUICK: Budget = Budget {
    bytes: 50_000_000,
    max: Duration::from_secs(6),
};
pub const HEAVY: Budget = Budget {
    bytes: 150_000_000,
    max: Duration::from_secs(10),
};
// The website's short download, which every region gets first to pick the ones for the full
// test. It ends inside ramp-up on a fast line, so it reads low, but it ranked regions in the
// same order as the quick test.
pub const SHORT: Budget = Budget {
    bytes: 10_000_000,
    max: Duration::from_secs(2),
};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Speed {
    pub mbps: f64,
    pub capped: bool,
}

const RAMP: Duration = Duration::from_secs(1);
const MIN: Duration = Duration::from_secs(3);
const WINDOW: Duration = Duration::from_secs(1);
const STABLE_RATIO: f64 = 0.1;
const SAMPLE_EVERY: Duration = Duration::from_millis(100);
// Each connection sits idle for a round trip between chunks, so a far region needs more of
// them to fill the line. Add one whenever a chunk still finishes quickly, as the website does.
const START_CONNECTIONS: usize = 4;
const MAX_CONNECTIONS: usize = 32;
const FAST_CHUNK: Duration = Duration::from_secs(1);
const CHUNK_TIMEOUT: Duration = Duration::from_secs(10);
const PING_TIMEOUT: Duration = Duration::from_secs(5);
const PINGS: usize = 3;

pub type Sample = (Duration, u64);

#[allow(clippy::cast_precision_loss)]
fn bytes_at(samples: &[Sample], at: Duration) -> f64 {
    let i = samples.partition_point(|(t, _)| *t <= at);
    match (
        i.checked_sub(1).and_then(|j| samples.get(j)),
        samples.get(i),
    ) {
        (Some(&(t0, b0)), Some(&(t1, b1))) => {
            b0 as f64
                + (b1 - b0) as f64 * at.saturating_sub(t0).as_secs_f64()
                    / t1.saturating_sub(t0).as_secs_f64()
        }
        (Some(&(_, b0)), None) => b0 as f64,
        (None, _) => 0.0,
    }
}

fn mbps(bytes: f64, over: Duration) -> f64 {
    bytes * 8.0 / over.as_secs_f64() / 1e6
}

pub fn steady_mbps(samples: &[Sample]) -> Option<f64> {
    let &(end, _) = samples.last()?;
    if end <= RAMP {
        return average_mbps(samples);
    }
    let steady = bytes_at(samples, end) - bytes_at(samples, RAMP);
    if steady > 0.0 {
        Some(mbps(steady, end.saturating_sub(RAMP)))
    } else {
        average_mbps(samples)
    }
}

#[allow(clippy::cast_precision_loss)]
pub fn average_mbps(samples: &[Sample]) -> Option<f64> {
    let &(end, total) = samples.last()?;
    (total > 0 && !end.is_zero()).then(|| mbps(total as f64, end))
}

pub fn is_stable(samples: &[Sample]) -> bool {
    let Some(&(now, _)) = samples.last() else {
        return false;
    };
    if now < MIN {
        return false;
    }
    let mark = bytes_at(samples, now.saturating_sub(WINDOW));
    let last = bytes_at(samples, now) - mark;
    let before = mark - bytes_at(samples, now.saturating_sub(WINDOW * 2));
    before > 0.0 && (last - before).abs() / before <= STABLE_RATIO
}

struct Run {
    start: Instant,
    budget: u64,
    committed: AtomicU64,
    received: AtomicU64,
    last_byte_nanos: AtomicU64,
    next_chunk: AtomicUsize,
    wanted: AtomicUsize,
    exhausted: AtomicBool,
    stop: AtomicBool,
}

impl Run {
    fn elapsed_nanos(&self) -> u64 {
        u64::try_from(self.start.elapsed().as_nanos()).unwrap_or(u64::MAX)
    }
}

pub async fn speed(client: &Client, hosts: &[String], budget: Budget) -> Option<Speed> {
    let hosts = Arc::new(warm_up(client, hosts).await);
    if hosts.is_empty() {
        return None;
    }
    let warm_bytes = hosts.len() as u64 * catalog().chunks.iter().map(|c| c.bytes).sum::<u64>();
    let run = Arc::new(Run {
        start: Instant::now(),
        budget: budget.bytes,
        committed: AtomicU64::new(warm_bytes),
        received: AtomicU64::new(0),
        last_byte_nanos: AtomicU64::new(0),
        next_chunk: AtomicUsize::new(0),
        wanted: AtomicUsize::new(0),
        exhausted: AtomicBool::new(false),
        stop: AtomicBool::new(false),
    });
    let mut workers = JoinSet::new();
    for id in 0..START_CONNECTIONS {
        workers.spawn(worker(
            client.clone(),
            Arc::clone(&hosts),
            Arc::clone(&run),
            id,
        ));
    }
    let mut spawned = START_CONNECTIONS;
    let mut samples: Vec<Sample> = vec![(Duration::ZERO, 0)];
    let mut ticks = tokio::time::interval(SAMPLE_EVERY);
    ticks.tick().await;
    loop {
        ticks.tick().await;
        samples.push((run.start.elapsed(), run.received.load(Relaxed)));
        while workers.try_join_next().is_some() {}
        while spawned < MAX_CONNECTIONS && run.wanted.load(Relaxed) > 0 {
            run.wanted.fetch_sub(1, Relaxed);
            workers.spawn(worker(
                client.clone(),
                Arc::clone(&hosts),
                Arc::clone(&run),
                spawned,
            ));
            spawned += 1;
        }
        let now = run.start.elapsed();
        if workers.is_empty() {
            // Everyone stopped (budget spent or errors): the run ended at the last byte, not at
            // this tick, or the idle gap would read as a slower line.
            let end = Duration::from_nanos(run.last_byte_nanos.load(Relaxed));
            samples.retain(|(t, _)| *t < end);
            samples.push((end, run.received.load(Relaxed)));
            break;
        }
        if now >= budget.max || is_stable(&samples) {
            break;
        }
    }
    run.stop.store(true, Relaxed);
    workers.abort_all();
    let end = samples.last().map_or(Duration::ZERO, |s| s.0);
    let capped = run.exhausted.load(Relaxed) && end < MIN;
    let mbps = if capped {
        average_mbps(&samples)
    } else {
        steady_mbps(&samples)
    }?;
    Some(Speed { mbps, capped })
}

async fn worker(client: Client, hosts: Arc<Vec<String>>, run: Arc<Run>, id: usize) {
    let host = &hosts[id % hosts.len()];
    let chunks = &catalog().chunks;
    while !run.stop.load(Relaxed) {
        let chunk = &chunks[run.next_chunk.fetch_add(1, Relaxed) % chunks.len()];
        // Counted at full size before the request starts, so the budget is a hard ceiling.
        if run.committed.fetch_add(chunk.bytes, Relaxed) + chunk.bytes > run.budget {
            run.exhausted.store(true, Relaxed);
            return;
        }
        let began = Instant::now();
        let fetched = timeout(CHUNK_TIMEOUT, fetch_chunk(&client, host, chunk, Some(&run))).await;
        if !matches!(fetched, Ok(Ok(bytes)) if bytes == chunk.bytes) {
            return;
        }
        if began.elapsed() < FAST_CHUNK {
            run.wanted.fetch_add(1, Relaxed);
        }
    }
}

async fn fetch_chunk(
    client: &Client,
    host: &str,
    chunk: &Chunk,
    run: Option<&Run>,
) -> reqwest::Result<u64> {
    let mut response = client
        .get(format!("https://{host}{}", chunk.path))
        .send()
        .await?
        .error_for_status()?;
    let mut received = 0;
    while let Some(piece) = response.chunk().await? {
        received += piece.len() as u64;
        if let Some(run) = run {
            run.received.fetch_add(piece.len() as u64, Relaxed);
            run.last_byte_nanos.store(run.elapsed_nanos(), Relaxed);
            if run.stop.load(Relaxed) {
                break;
            }
        }
    }
    Ok(received)
}

// Fetching each chunk once first puts it in the server's cache, like a popular game, and proves
// the server still holds it at the size we expect.
async fn warm_up(client: &Client, hosts: &[String]) -> Vec<String> {
    let mut checks = JoinSet::new();
    for host in hosts {
        let (client, host) = (client.clone(), host.clone());
        checks.spawn(async move {
            for chunk in &catalog().chunks {
                let fetched =
                    timeout(CHUNK_TIMEOUT, fetch_chunk(&client, &host, chunk, None)).await;
                if !matches!(fetched, Ok(Ok(bytes)) if bytes == chunk.bytes) {
                    return None;
                }
            }
            Some(host)
        });
    }
    let mut live = Vec::new();
    while let Some(checked) = checks.join_next().await {
        if let Ok(Some(host)) = checked {
            live.push(host);
        }
    }
    hosts.iter().filter(|h| live.contains(h)).cloned().collect()
}

pub async fn ping(client: &Client, host: &str) -> Option<Duration> {
    let url = format!("https://{host}/");
    let mut samples = Vec::with_capacity(PINGS);
    // The first request pays for DNS, TCP and TLS; the rest reuse its connection.
    for attempt in 0..=PINGS {
        let began = Instant::now();
        let response = timeout(PING_TIMEOUT, async {
            client.get(&url).send().await?.bytes().await
        })
        .await;
        if !matches!(response, Ok(Ok(_))) {
            return None;
        }
        if attempt > 0 {
            samples.push(began.elapsed());
        }
    }
    samples.sort_unstable();
    samples.get(samples.len() / 2).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    fn steady(mbps: u64, until_ms: u64) -> Vec<Sample> {
        (0..=until_ms / 100)
            .map(|i| (ms(i * 100), mbps * 1_000_000 / 8 * i / 10))
            .collect()
    }

    #[test]
    fn reads_a_steady_line() {
        let samples = steady(200, 4000);
        assert!((steady_mbps(&samples).unwrap() - 200.0).abs() < 0.5);
        assert!(is_stable(&samples));
    }

    #[test]
    fn leaves_the_ramp_out() {
        let mut samples: Vec<Sample> = vec![(ms(0), 0), (ms(1000), 1_000_000)];
        samples.extend((1..=30).map(|i| (ms(1000 + i * 100), 1_000_000 + i * 2_500_000)));
        assert!((steady_mbps(&samples).unwrap() - 200.0).abs() < 0.5);
        assert!(average_mbps(&samples).unwrap() < 160.0);
    }

    #[test]
    fn is_not_stable_while_still_climbing_or_too_early() {
        assert!(!is_stable(&steady(200, 2500)));
        let climbing: Vec<Sample> = (0..=40).map(|i| (ms(i * 100), i * i * 40_000)).collect();
        assert!(!is_stable(&climbing));
    }

    #[test]
    fn interpolates_between_uneven_samples() {
        let samples: Vec<Sample> = vec![(ms(0), 0), (ms(1050), 1_050_000), (ms(3100), 3_100_000)];
        assert!((bytes_at(&samples, ms(2000)) - 2_000_000.0).abs() < 1.0);
    }

    #[test]
    fn has_no_reading_without_data() {
        assert_eq!(steady_mbps(&[]), None);
        assert_eq!(steady_mbps(&[(ms(0), 0), (ms(500), 0)]), None);
        assert!(!is_stable(&[]));
    }
}
