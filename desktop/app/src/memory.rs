use downloadregion_engine::policy;
use downloadregion_engine::survey::{RegionResult, Round};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Memory {
    pub last: Option<Check>,
    pub offer: Option<Offer>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub at: u64,
    pub current: Option<u32>,
    #[serde(default)]
    pub best: Option<u32>,
    pub rows: Vec<Row>,
    pub during_download: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub cell: u32,
    pub name: String,
    pub mbps: Option<f64>,
    pub capped: bool,
    pub ping_ms: Option<u64>,
    // Files saved before short readings were kept hold full tests only.
    #[serde(default = "yes")]
    pub full: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub cell: u32,
    pub from: u32,
    pub at: u64,
    pub deferred_at: Option<u64>,
    // Too small a gain to recommend: the window mentions it, and nothing switches by itself.
    #[serde(default)]
    pub small: bool,
}

impl Row {
    pub fn new(result: &RegionResult, round: Round) -> Self {
        let speed = match round {
            Round::Short => result.short,
            Round::Full => result.speed,
        };
        Self {
            cell: result.cell,
            name: result.name.clone(),
            mbps: speed.map(|s| s.mbps),
            capped: speed.is_some_and(|s| s.capped),
            ping_ms: result
                .ping
                .map(|p| u64::try_from(p.as_millis()).unwrap_or(u64::MAX)),
            full: round == Round::Full,
        }
    }
}

// Short downloads end inside ramp-up, so their speeds don't compare with full tests and go after.
pub fn rows(results: &[RegionResult]) -> Vec<Row> {
    let (full, mut rest): (Vec<_>, Vec<_>) = policy::ranked(results)
        .into_iter()
        .partition(|r| r.speed.is_some());
    let short = |r: &RegionResult| r.short.map_or(0.0, |s| s.mbps);
    rest.sort_by(|a, b| short(b).total_cmp(&short(a)));
    let full = full.into_iter().map(|r| Row::new(r, Round::Full));
    let rest = rest.into_iter().map(|r| Row::new(r, Round::Short));
    full.chain(rest).collect()
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use downloadregion_engine::measure::Speed;

    use super::*;

    fn result(cell: u32, short: Option<f64>, full: Option<f64>) -> RegionResult {
        let speed = |mbps| Speed {
            mbps,
            capped: false,
        };
        RegionResult {
            cell,
            name: format!("cell {cell}"),
            hosts: Vec::new(),
            ping: short.map(|_| Duration::from_millis(20)),
            short: short.map(speed),
            speed: full.map(speed),
        }
    }

    #[test]
    fn lists_full_tests_first_then_short_ones_then_regions_without_an_answer() {
        let results = [
            result(1, None, None),
            result(4, Some(60.0), None),
            result(5, Some(90.0), None),
            result(31, Some(80.0), Some(200.0)),
        ];
        let listed: Vec<_> = rows(&results)
            .iter()
            .map(|r| (r.cell, r.mbps, r.full))
            .collect();
        assert_eq!(
            listed,
            [
                (31, Some(200.0), true),
                (5, Some(90.0), false),
                (4, Some(60.0), false),
                (1, None, false)
            ]
        );
    }

    #[test]
    fn reads_files_saved_by_older_versions() {
        let saved = r#"{"last":{"at":5,"current":1,"rows":[{"cell":1,"name":"US - Chicago","mbps":90.0,"capped":false,"pingMs":12}],"duringDownload":false},"offer":{"cell":31,"from":1,"at":5,"deferredAt":null}}"#;
        let memory: Memory = serde_json::from_str(saved).unwrap();
        let last = memory.last.unwrap();
        assert!(last.rows[0].full);
        assert_eq!(last.best, None);
        assert!(!memory.offer.unwrap().small);
    }
}
