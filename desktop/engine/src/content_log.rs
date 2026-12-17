use std::collections::HashMap;
use std::path::Path;
use std::{fs, io};

#[derive(Debug, Default, PartialEq)]
pub struct LogSummary {
    pub cell: Option<u32>,
    pub download_mbps: Option<f64>,
    pub game_running: bool,
    pub hosts: Vec<HostTotal>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct HostTotal {
    pub host: String,
    pub bytes: u64,
    pub secs: u64,
}

impl LogSummary {
    pub fn downloading(&self) -> bool {
        self.download_mbps.is_some_and(|mbps| mbps > 0.0)
    }
}

impl HostTotal {
    #[allow(clippy::cast_precision_loss)]
    pub fn mbps(&self) -> f64 {
        if self.secs == 0 {
            0.0
        } else {
            self.bytes as f64 * 8.0 / self.secs as f64 / 1e6
        }
    }
}

pub fn read(path: &Path) -> io::Result<LogSummary> {
    let bytes = fs::read(path)?;
    Ok(summarize(&String::from_utf8_lossy(&bytes)))
}

// Steam writes "Current download rate" about once a minute only while a download runs, and a
// final 0.000 line when it stops. Lines before the last "Client version" belong to an earlier
// Steam session, so they say nothing about what Steam is doing now.
pub fn summarize(log: &str) -> LogSummary {
    let session_start = log
        .rfind("] Client version: ")
        .map_or(0, |i| log[..i].rfind('\n').map_or(0, |n| n + 1));
    let mut summary = LogSummary::default();
    let mut running: HashMap<&str, bool> = HashMap::new();
    for line in log[session_start..].lines() {
        let text = message(line);
        if let Some(cell) = between(text, "(CellID ", " /").and_then(|c| c.parse().ok()) {
            summary.cell = Some(cell);
        } else if let Some(rate) = between(text, "Current download rate: ", " Mbps") {
            summary.download_mbps = rate.parse().ok();
        } else if let Some((app, state)) = text
            .strip_prefix("AppID ")
            .and_then(|t| t.split_once(" state changed : "))
        {
            running.insert(app, state.contains("App Running"));
        }
    }
    summary.game_running = running.values().any(|&r| r);
    summary.hosts = host_totals(log);
    summary
}

fn host_totals(log: &str) -> Vec<HostTotal> {
    let mut totals: Vec<HostTotal> = Vec::new();
    for line in log.lines() {
        let Some((host, bytes, secs)) = stats(message(line)) else {
            continue;
        };
        match totals.iter_mut().find(|t| t.host == host) {
            Some(total) => {
                total.bytes += bytes;
                total.secs += secs;
            }
            None => totals.push(HostTotal {
                host: host.to_owned(),
                bytes,
                secs,
            }),
        }
    }
    totals.sort_by_key(|t| std::cmp::Reverse(t.bytes));
    totals
}

fn stats(text: &str) -> Option<(&str, u64, u64)> {
    let rest = text.strip_prefix("stats: (")?;
    let (_, rest) = rest.split_once(") ")?;
    let (host, rest) = rest.split_once(": ").filter(|(host, _)| !host.is_empty())?;
    let (bytes, rest) = rest.split_once(" Bytes, ")?;
    let (secs, _) = rest.split_once(" sec")?;
    Some((host, bytes.parse().ok()?, secs.parse().ok()?))
}

fn message(line: &str) -> &str {
    line.split_once("] ").map_or(line, |(_, text)| text)
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let (_, rest) = text.split_once(start)?;
    rest.split_once(end).map(|(value, _)| value)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOG: &str = include_str!("../tests/fixtures/content_log.txt");

    #[test]
    fn reads_the_current_session_only() {
        let summary = summarize(LOG);
        assert_eq!(summary.cell, Some(31));
        assert_eq!(summary.download_mbps, Some(274.354));
        assert!(summary.downloading());
        assert!(!summary.game_running);
    }

    #[test]
    fn sees_a_running_game() {
        let log = format!(
            "{LOG}[2026-12-16 21:30:00] AppID 570 state changed : Fully Installed,App Running,\n"
        );
        assert!(summarize(&log).game_running);
    }

    #[test]
    fn a_zero_rate_means_the_download_stopped() {
        let log = format!("{LOG}[2026-12-16 21:22:25] Current download rate: 0.000 Mbps\n");
        assert!(!summarize(&log).downloading());
    }

    #[test]
    fn a_fresh_steam_start_forgets_the_old_session() {
        let log = format!("{LOG}[2026-12-17 08:00:00] Client version: 1797451043\n");
        let summary = summarize(&log);
        assert_eq!(summary.cell, None);
        assert!(!summary.downloading());
    }

    #[test]
    fn totals_each_host_across_the_whole_log() {
        let hosts = summarize(LOG).hosts;
        let names: Vec<&str> = hosts.iter().map(|h| h.host.as_str()).collect();
        assert_eq!(
            names,
            [
                "steam-cache.isp.example.net",
                "cache2-sea1.steamcontent.com",
                "cache4-ord1.steamcontent.com"
            ]
        );
        assert_eq!(hosts[2].bytes, 300_041_968);
        assert_eq!(hosts[2].secs, 200);
        assert!((hosts[1].mbps() - 80.0).abs() < 1e-9);
    }

    #[test]
    fn ignores_an_empty_log() {
        assert_eq!(summarize(""), LogSummary::default());
    }
}
