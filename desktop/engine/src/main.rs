use std::error::Error;
use std::io::{self, BufRead, Write};
use std::process::ExitCode;

use downloadregion_engine::catalog::{catalog, region_name};
use downloadregion_engine::config::{self, Change};
use downloadregion_engine::content_log;
use downloadregion_engine::http_client;
use downloadregion_engine::measure::{HEAVY, QUICK, Speed};
use downloadregion_engine::policy::{self, Action, SteamState};
use downloadregion_engine::steam::{self, Install, SteamError};
use downloadregion_engine::survey::{Round, survey};

type Fallible = Result<(), Box<dyn Error + Send + Sync>>;

const USAGE: &str = "\
Usage:
  download-region status          Show Steam's region setting and what Steam is doing
  download-region test [--heavy]  Measure every region and the one Steam uses now
  download-region set <cell>      Switch Steam's download region (asks before restarting Steam)
  download-region restore         Restore the region you had before the first switch
  download-region regions         List regions and their cell numbers";

const SPEED_TESTS: usize = 3;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = match args.as_slice() {
        ["status"] => status(),
        ["test"] => test(false).await,
        ["test", "--heavy"] => test(true).await,
        ["set", cell] => set(cell),
        ["restore"] => restore(),
        ["regions"] => {
            regions();
            Ok(())
        }
        _ => Err(USAGE.into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn install() -> Result<Install, Box<dyn Error + Send + Sync>> {
    Install::locate().ok_or_else(|| "Steam was not found. Install Steam, or start it once so Windows records where it lives.".into())
}

fn label(cell: u32) -> String {
    region_name(cell).map_or_else(
        || format!("cell {cell}"),
        |name| format!("{name} (cell {cell})"),
    )
}

fn status() -> Fallible {
    let install = install()?;
    let setting = config::read(&install.config())?;
    let log = content_log::read(&install.content_log()).ok();
    println!("Steam folder: {}", install.root().display());
    let state = policy::steam_state(steam::is_running()?, log.as_ref());
    println!(
        "Steam: {}",
        match state {
            SteamState::Closed => "closed".to_owned(),
            SteamState::Idle => "open, not downloading".to_owned(),
            SteamState::Downloading => format!(
                "downloading at {:.0} Mbps",
                log.as_ref()
                    .and_then(|log| log.download_mbps)
                    .unwrap_or(0.0)
            ),
            SteamState::Playing => "a game is running".to_owned(),
            SteamState::Unknown => "open (its content log could not be read)".to_owned(),
        }
    );
    println!(
        "Download region you chose: {}",
        setting.chosen.map_or_else(|| "none".to_owned(), label)
    );
    println!(
        "Steam's own pick for your location: {}",
        setting
            .steam_pick
            .map_or_else(|| "unknown".to_owned(), label)
    );
    let Some(log) = log else {
        return Ok(());
    };
    if let Some(cell) = log.cell {
        println!("Region Steam used in its last session: {}", label(cell));
    }
    if !log.hosts.is_empty() {
        println!("\nSpeeds Steam logged per server in its content log:");
        for host in log.hosts.iter().take(10) {
            println!(
                "  {:<40} {:>8} MB {:>8.0} Mbps",
                host.host,
                host.bytes / 1_000_000,
                host.mbps()
            );
        }
    }
    Ok(())
}

async fn test(heavy: bool) -> Fallible {
    let found = Install::locate();
    let running = steam::is_running()?;
    let setting = found
        .as_ref()
        .and_then(|install| config::read(&install.config()).ok())
        .unwrap_or_default();
    let log = found
        .as_ref()
        .and_then(|install| content_log::read(&install.content_log()).ok());
    let current = setting
        .chosen
        .or(log.as_ref().and_then(|log| log.cell))
        .or(setting.steam_pick);
    let state = policy::steam_state(running, log.as_ref());
    if state == SteamState::Downloading {
        println!(
            "Steam is downloading right now, so these readings may be lower than your connection's full speed.\n"
        );
    }
    let budget = if heavy { HEAVY } else { QUICK };
    println!(
        "Checking {} regions with a short download each, then testing the fastest {SPEED_TESTS} and your current one...",
        catalog().regions.len()
    );
    let client = http_client()?;
    let mut full_started = false;
    let results = survey(&client, current, budget, SPEED_TESTS, |step| {
        if !step.finished {
            return;
        }
        if step.round == Round::Full && !full_started {
            full_started = true;
            println!("\nFull test:");
        }
        let speed = match step.round {
            Round::Short => step.region.short,
            Round::Full => step.region.speed,
        };
        println!("  {:<28} {}", step.region.name, describe(speed));
    })
    .await;
    println!("\nRanking:");
    for (place, r) in policy::ranked(&results)
        .iter()
        .enumerate()
        .filter(|(_, r)| r.speed.is_some())
    {
        let ping = r
            .ping
            .map_or_else(String::new, |p| format!("{} ms", p.as_millis()));
        println!(
            "  {}. {:<28} {:>10} {:>8}  cell {}",
            place + 1,
            r.name,
            describe(r.speed),
            ping,
            r.cell
        );
    }
    let Some(current) = current else {
        println!(
            "\nSteam has no region set yet. Run `download-region set <cell>` with the top cell."
        );
        return Ok(());
    };
    println!();
    match policy::decide(current, &results, state) {
        Action::Keep => println!(
            "Keep {}: no region measured clearly faster right now.",
            label(current)
        ),
        Action::Mention(cell) => {
            println!(
                "Keep {}: {} came out on top, but by too little to be worth a switch.",
                label(current),
                label(cell)
            );
        }
        Action::Apply(cell) | Action::Offer(cell) => {
            println!(
                "{} measured clearly faster than {}.",
                label(cell),
                label(current)
            );
            println!("Switch with: download-region set {cell}");
        }
    }
    Ok(())
}

fn describe(speed: Option<Speed>) -> String {
    match speed {
        Some(Speed { mbps, capped: true }) => format!("{mbps:.0}+ Mbps"),
        Some(Speed {
            mbps,
            capped: false,
        }) => format!("{mbps:.0} Mbps"),
        None => "no reading".to_owned(),
    }
}

fn set(cell: &str) -> Fallible {
    let cell: u32 = cell.parse().map_err(|_| {
        format!("{cell} is not a cell number. Run `download-region regions` to see them.")
    })?;
    let name = region_name(cell).ok_or_else(|| {
        format!("Cell {cell} is not a known download region. Run `download-region regions`.")
    })?;
    switch(
        Change::Region(cell),
        &format!("Download region set to {name}"),
    )
}

fn restore() -> Fallible {
    switch(
        Change::Original,
        "Download region set back to what you had before the first switch",
    )
}

fn switch(change: Change, done: &str) -> Fallible {
    let install = install()?;
    if steam::is_elevated()? {
        return Err(SteamError::Elevated.into());
    }
    match install.state()? {
        SteamState::Closed => {
            steam::change(&install, change)?;
            println!("{done}. Steam uses it the next time it starts.");
            return Ok(());
        }
        SteamState::Playing => return Err(SteamError::Playing.into()),
        SteamState::Unknown => return Err(SteamError::Unknown.into()),
        SteamState::Idle | SteamState::Downloading => {}
    }
    print!(
        "Steam will close and reopen to make the change, so a download in progress stops while it restarts. Continue? [y/N] "
    );
    io::stdout().flush()?;
    let mut answer = String::new();
    io::stdin().lock().read_line(&mut answer)?;
    if !answer.trim().eq_ignore_ascii_case("y") {
        println!("Nothing changed.");
        return Ok(());
    }
    println!("Closing Steam...");
    steam::restart_with(&install, change, || {
        println!(
            "Steam is still closing. If Steam asks you something, answer it there. Steam reopens once it has closed."
        );
    })?;
    println!("{done}. Steam has reopened with it.");
    Ok(())
}

fn regions() {
    for region in &catalog().regions {
        println!("  {:>3}  {}", region.cell, region.name);
    }
}
