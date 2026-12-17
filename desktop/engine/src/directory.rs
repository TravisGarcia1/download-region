use std::time::Duration;

use reqwest::Client;
use serde::Deserialize;

const TIMEOUT: Duration = Duration::from_secs(10);
const DIRECTORY: &str = "https://api.steampowered.com/IContentServerDirectoryService/GetServersForSteamPipe/v1/?cell_id=";

#[derive(Debug, Clone, Deserialize)]
pub struct Server {
    #[serde(rename = "type")]
    pub kind: String,
    pub host: String,
    #[serde(default)]
    pub https_support: String,
    #[serde(default)]
    pub priority_class: i64,
    #[serde(default)]
    pub weighted_load: f64,
}

#[derive(Deserialize)]
struct Envelope {
    response: Servers,
}

#[derive(Deserialize)]
struct Servers {
    servers: Vec<Server>,
}

// Asked from the user's own connection, Steam answers with the list its client would get,
// including in-ISP caches that a server elsewhere never sees.
pub async fn fetch(client: &Client, cell: u32) -> reqwest::Result<Vec<Server>> {
    let envelope: Envelope = client
        .get(format!("{DIRECTORY}{cell}"))
        .timeout(TIMEOUT)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(envelope.response.servers)
}

// Steam's client starts with the highest priority class and the least loaded servers in it,
// so these are the hosts a download in this region would use first.
pub fn preferred_hosts(servers: &[Server], limit: usize) -> Vec<String> {
    let mut usable: Vec<&Server> = servers
        .iter()
        .filter(|s| matches!(s.kind.as_str(), "SteamCache" | "CDN"))
        .filter(|s| s.https_support != "unavailable" && is_host(&s.host))
        .collect();
    usable.sort_by(|a, b| {
        b.priority_class
            .cmp(&a.priority_class)
            .then(a.weighted_load.total_cmp(&b.weighted_load))
    });
    let mut hosts: Vec<String> = Vec::new();
    for server in usable {
        if hosts.len() == limit {
            break;
        }
        if !hosts.contains(&server.host) {
            hosts.push(server.host.clone());
        }
    }
    hosts
}

// Hosts come from Steam's directory, but the app still builds every URL itself, so a host must
// be a plain DNS name: no scheme, port, path, credentials or IP address can ride along.
pub fn is_host(name: &str) -> bool {
    let labels: Vec<&str> = name.split('.').collect();
    name.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        && labels
            .last()
            .is_some_and(|tld| tld.bytes().all(|b| b.is_ascii_lowercase()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(kind: &str, host: &str, priority_class: i64, weighted_load: f64) -> Server {
        Server {
            kind: kind.to_owned(),
            host: host.to_owned(),
            https_support: "mandatory".to_owned(),
            priority_class,
            weighted_load,
        }
    }

    #[test]
    fn prefers_higher_priority_then_lower_load() {
        let servers = [
            server("SteamCache", "cache1-ord1.steamcontent.com", 6, 40.0),
            server("CDN", "steam-cache.isp.example.net", 7, 90.0),
            server("SteamCache", "cache2-ord1.steamcontent.com", 6, 30.0),
            server("SteamCache", "cache3-ord1.steamcontent.com", 5, 10.0),
        ];
        assert_eq!(
            preferred_hosts(&servers, 3),
            [
                "steam-cache.isp.example.net",
                "cache2-ord1.steamcontent.com",
                "cache1-ord1.steamcontent.com"
            ]
        );
    }

    #[test]
    fn skips_unknown_types_plain_http_and_bad_names() {
        let mut http_only = server("CDN", "steampipe.akamaized.net", 9, 1.0);
        http_only.https_support = "unavailable".to_owned();
        let servers = [
            http_only,
            server("OpenCache", "lancache.local.example", 9, 1.0),
            server("SteamCache", "198.51.100.7", 9, 1.0),
            server("SteamCache", "cache1-sea1.steamcontent.com", 1, 1.0),
            server("SteamCache", "cache1-sea1.steamcontent.com", 1, 2.0),
        ];
        assert_eq!(
            preferred_hosts(&servers, 4),
            ["cache1-sea1.steamcontent.com"]
        );
    }

    #[test]
    fn accepts_only_plain_dns_names() {
        assert!(is_host("cache12-ord1.steamcontent.com"));
        assert!(is_host("steam-cache.isp.example.net"));
        for bad in [
            "",
            "localhost",
            "198.51.100.7",
            "evil.example/x",
            "evil.example:8443",
            "user@evil.example",
            "a..example",
            "-a.example",
            "Cache1-ord1.steamcontent.com",
            "evil.example?x",
        ] {
            assert!(!is_host(bad), "{bad}");
        }
    }

    #[test]
    fn parses_steam_directory_json() {
        let json = r#"{"response":{"servers":[{"type":"SteamCache","source_id":1,"cell_id":1,"load":38,
            "weighted_load":46,"num_entries_in_client_list":1,"host":"cache13-ord1.steamcontent.com",
            "vhost":"cache13-ord1.steamcontent.com","https_support":"mandatory","priority_class":6}]}}"#;
        let envelope: Envelope = serde_json::from_str(json).unwrap();
        assert_eq!(
            preferred_hosts(&envelope.response.servers, 3),
            ["cache13-ord1.steamcontent.com"]
        );
    }
}
