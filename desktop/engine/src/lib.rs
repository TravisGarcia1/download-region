pub mod catalog;
pub mod config;
pub mod content_log;
pub mod directory;
pub mod measure;
pub mod policy;
pub mod steam;
pub mod survey;
mod vdf;

use std::time::Duration;

use reqwest::{Client, redirect};

pub fn http_client() -> reqwest::Result<Client> {
    Client::builder()
        .user_agent(concat!(
            "DownloadRegion/",
            env!("CARGO_PKG_VERSION"),
            " (+https://downloadregion.com)"
        ))
        .https_only(true)
        .redirect(redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .build()
}
