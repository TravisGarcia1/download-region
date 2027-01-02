use downloadregion_engine::policy;
use downloadregion_engine::survey::RegionResult;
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
    pub fn from_result(result: &RegionResult) -> Self {
        Self {
            cell: result.cell,
            name: result.name.clone(),
            mbps: result.speed.map(|s| s.mbps),
            capped: result.speed.is_some_and(|s| s.capped),
            ping_ms: result
                .ping
                .map(|p| u64::try_from(p.as_millis()).unwrap_or(u64::MAX)),
        }
    }
}

pub fn measured_rows(results: &[RegionResult]) -> Vec<Row> {
    policy::ranked(results)
        .into_iter()
        .filter(|r| r.speed.is_some())
        .map(Row::from_result)
        .collect()
}
