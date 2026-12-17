use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};
use std::{fmt, io};

use crate::config::{self, Change, ConfigError};
use crate::content_log;
use crate::policy::{self, SteamState};

const DEFAULT_ROOT: &str = r"C:\Program Files (x86)\Steam";
const SLOW_CLOSE: Duration = Duration::from_secs(30);
const POLL_EVERY: Duration = Duration::from_millis(500);
const HIGH_INTEGRITY: u32 = 12288;

#[derive(Debug)]
pub enum SteamError {
    Elevated,
    Running,
    Playing,
    Unknown,
    Config(ConfigError),
    Io(io::Error),
}

impl fmt::Display for SteamError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Elevated => f.write_str(
                "This window runs as administrator, and Steam would restart with admin rights too. Run Download Region from a normal window.",
            ),
            Self::Running => f.write_str("Steam is open. Close Steam first, then try again."),
            Self::Playing => f.write_str("A game is running. Close the game, then try again."),
            Self::Unknown => f.write_str(
                "Steam's content log could not be read, so there is no telling whether a game is running. Close Steam yourself, then try again.",
            ),
            Self::Config(e) => e.fmt(f),
            Self::Io(e) => write!(f, "could not check or control Steam: {e}"),
        }
    }
}

impl std::error::Error for SteamError {}

impl From<ConfigError> for SteamError {
    fn from(e: ConfigError) -> Self {
        Self::Config(e)
    }
}

impl From<io::Error> for SteamError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

pub struct Install {
    root: PathBuf,
}

impl Install {
    pub fn at(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn locate() -> Option<Self> {
        registry_root()
            .into_iter()
            .chain([PathBuf::from(DEFAULT_ROOT)])
            .map(Self::at)
            .find(|install| install.config().is_file())
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn config(&self) -> PathBuf {
        self.root.join("config").join("config.vdf")
    }

    pub fn content_log(&self) -> PathBuf {
        self.root.join("logs").join("content_log.txt")
    }

    pub fn state(&self) -> io::Result<SteamState> {
        let log = content_log::read(&self.content_log()).ok();
        Ok(policy::steam_state(is_running()?, log.as_ref()))
    }

    fn exe(&self) -> PathBuf {
        self.root.join("steam.exe")
    }
}

pub fn is_running() -> io::Result<bool> {
    if cfg!(windows) {
        let output = hidden("tasklist")
            .args(["/FI", "IMAGENAME eq steam.exe", "/FO", "CSV", "/NH"])
            .output()?;
        Ok(lists_steam(&String::from_utf8_lossy(&output.stdout)))
    } else {
        Ok(false)
    }
}

// An elevated process would start Steam, and every game it launches, with admin rights, from a
// path that any program of the user's can change in the registry.
pub fn is_elevated() -> io::Result<bool> {
    if !cfg!(windows) {
        return Ok(false);
    }
    let output = hidden("whoami")
        .args(["/groups", "/fo", "csv", "/nh"])
        .output()?;
    integrity_level(&String::from_utf8_lossy(&output.stdout))
        .map(|level| level >= HIGH_INTEGRITY)
        .ok_or_else(|| io::Error::other("whoami did not report this window's integrity level"))
}

pub fn change(install: &Install, change: Change) -> Result<(), SteamError> {
    if is_elevated()? {
        return Err(SteamError::Elevated);
    }
    if is_running()? {
        return Err(SteamError::Running);
    }
    Ok(config::apply(&install.config(), change)?)
}

// Steam reads the region only when it starts. Steam is reopened even when the change fails, so
// the user never ends up without Steam because of this app.
pub fn restart_with(
    install: &Install,
    change: Change,
    still_closing: impl FnOnce(),
) -> Result<(), SteamError> {
    if is_elevated()? {
        return Err(SteamError::Elevated);
    }
    match install.state()? {
        SteamState::Closed => return Ok(config::apply(&install.config(), change)?),
        SteamState::Playing => return Err(SteamError::Playing),
        SteamState::Unknown => return Err(SteamError::Unknown),
        SteamState::Idle | SteamState::Downloading => {}
    }
    config::check(&install.config(), change)?;
    detached(install).arg("-shutdown").spawn()?;
    let applied = match wait_until_closed(still_closing) {
        Ok(()) => config::apply(&install.config(), change).map_err(SteamError::from),
        Err(e) => Err(e.into()),
    };
    detached(install).spawn()?;
    applied
}

// Steam can wait on a question of its own (a cloud sync, a game to close) for as long as the user
// takes. Giving up would leave Steam closed once they answer, so this waits as long as Steam does.
fn wait_until_closed(still_closing: impl FnOnce()) -> io::Result<()> {
    let started = Instant::now();
    let mut notice = Some(still_closing);
    while is_running()? {
        if started.elapsed() >= SLOW_CLOSE
            && let Some(notice) = notice.take()
        {
            notice();
        }
        sleep(POLL_EVERY);
    }
    Ok(())
}

fn detached(install: &Install) -> Command {
    let mut command = Command::new(install.exe());
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

#[cfg(windows)]
fn registry_root() -> Option<PathBuf> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;
    let steam = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam")
        .ok()?;
    steam
        .get_value::<String, _>("SteamPath")
        .ok()
        .map(PathBuf::from)
}

#[cfg(not(windows))]
fn registry_root() -> Option<PathBuf> {
    None
}

// A full System32 path, because Windows looks for a bare program name in the app's own folder
// first, where a planted tasklist.exe could stand in for the real one.
fn hidden(program: &str) -> Command {
    let windows =
        std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from);
    #[allow(unused_mut)]
    let mut command = Command::new(windows.join("System32").join(format!("{program}.exe")));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

// Mandatory label SIDs (S-1-16-<level>) read the same in every Windows language, unlike the
// group names beside them.
fn integrity_level(groups_csv: &str) -> Option<u32> {
    groups_csv.split('"').find_map(|field| {
        field
            .strip_prefix("S-1-16-")
            .and_then(|level| level.parse().ok())
    })
}

fn lists_steam(tasklist_csv: &str) -> bool {
    tasklist_csv
        .lines()
        .any(|line| line.to_ascii_lowercase().starts_with("\"steam.exe\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_integrity_level_in_any_language() {
        let elevated = "\"Jeder\",\"Bekannte Gruppe\",\"S-1-1-0\",\"Verbindliche Gruppe\"\r\n\"Verbindliche Beschriftung\\Hohe Verbindlichkeitsstufe\",\"Bezeichnung\",\"S-1-16-12288\",\"\"\r\n";
        let normal = "\"Everyone\",\"Well-known group\",\"S-1-1-0\",\"Mandatory group\"\r\n\"Mandatory Label\\Medium Mandatory Level\",\"Label\",\"S-1-16-8192\",\"\"\r\n";
        assert_eq!(integrity_level(elevated), Some(12288));
        assert_eq!(integrity_level(normal), Some(8192));
        assert_eq!(integrity_level("ERROR: Access is denied.\r\n"), None);
    }

    #[test]
    fn finds_steam_in_tasklist_output() {
        assert!(lists_steam(
            "\"steam.exe\",\"10432\",\"Console\",\"1\",\"152,604 K\"\r\n"
        ));
        assert!(lists_steam(
            "\"Steam.exe\",\"10432\",\"Console\",\"1\",\"152,604 K\"\r\n"
        ));
        assert!(!lists_steam(
            "\"steamwebhelper.exe\",\"2211\",\"Console\",\"1\",\"52,604 K\"\r\n"
        ));
        assert!(!lists_steam(
            "INFO: No tasks are running which match the specified criteria.\r\n"
        ));
    }

    #[test]
    fn builds_paths_inside_the_install() {
        let install = Install::at("steam-root");
        assert_eq!(
            install.config(),
            Path::new("steam-root").join("config").join("config.vdf")
        );
        assert_eq!(
            install.content_log(),
            Path::new("steam-root").join("logs").join("content_log.txt")
        );
    }
}
