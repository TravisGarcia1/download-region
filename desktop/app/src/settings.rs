use std::time::Duration;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Schedule {
    Every6Hours,
    Every12Hours,
    Daily,
    Manual,
}

impl Schedule {
    pub fn interval(self) -> Option<Duration> {
        let hours = match self {
            Self::Every6Hours => 6,
            Self::Every12Hours => 12,
            Self::Daily => 24,
            Self::Manual => return None,
        };
        Some(Duration::from_hours(hours))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub schedule: Schedule,
    pub start_with_windows: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schedule: Schedule::Every12Hours,
            start_with_windows: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_names_the_window_sends() {
        let settings: Settings =
            serde_json::from_str(r#"{"schedule":"every6Hours","startWithWindows":false}"#).unwrap();
        assert_eq!(settings.schedule, Schedule::Every6Hours);
        assert!(!settings.start_with_windows);
        assert!(serde_json::from_str::<Schedule>(r#""hourly""#).is_err());
        assert_eq!(Schedule::Manual.interval(), None);
        assert_eq!(Schedule::Daily.interval(), Some(Duration::from_hours(24)));
    }
}
