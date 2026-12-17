use std::ffi::OsStr;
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
const OPEN_GRACE: Duration = Duration::from_secs(20);
const HIGH_INTEGRITY: u32 = 12288;
const EXIT_STEAM: &str = "steam://exit";
const OPEN_STEAM: &str = "steam://open/main";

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
                "Download Region is running as administrator, so Steam would restart as administrator too. Start Download Region without administrator rights.",
            ),
            Self::Running => f.write_str("Steam is open. Close Steam first, then try again."),
            Self::Playing => f.write_str("A game is running. Close the game, then try again."),
            Self::Unknown => f.write_str(
                "Steam's download log can't be read, so Download Region can't tell whether a game is running. Close Steam yourself, then try again.",
            ),
            Self::Config(e) => e.fmt(f),
            Self::Io(e) => write!(f, "couldn't check or control Steam: {e}"),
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
    hand_to_explorer(EXIT_STEAM)?;
    let applied = match wait_until_closed(still_closing) {
        Ok(()) => config::apply(&install.config(), change).map_err(SteamError::from),
        Err(e) => Err(e.into()),
    };
    reopen(install)?;
    applied
}

// The steam:// link needs Steam's URL handler. If that registration is missing, Steam never
// starts from the link, so after a grace period Explorer opens the install's steam.exe instead.
fn reopen(install: &Install) -> io::Result<()> {
    hand_to_explorer(OPEN_STEAM)?;
    let started = Instant::now();
    while started.elapsed() < OPEN_GRACE {
        sleep(POLL_EVERY);
        if is_running().unwrap_or(true) {
            return Ok(());
        }
    }
    hand_to_explorer(install.root().join("steam.exe"))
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

// Steam opens and closes through its own steam:// links, which Explorer passes on, so Steam never
// runs as a child of this app. Inside the Store package a child would share the app's container:
// its registry writes would land in the app's private copy, and a Store update of this app would
// end Steam along with every game it started.
fn hand_to_explorer(target: impl AsRef<OsStr>) -> io::Result<()> {
    Command::new(windows_dir().join("explorer.exe"))
        .arg(target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(drop)
}

fn windows_dir() -> PathBuf {
    std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from)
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
        .map(|raw| windows_path(&raw))
}

#[cfg(not(windows))]
fn registry_root() -> Option<PathBuf> {
    None
}

// Steam stores SteamPath with forward slashes. Explorer reads a / in its argument as the start of
// an option, so it would open a folder window instead of steam.exe.
#[cfg(any(windows, test))]
fn windows_path(raw: &str) -> PathBuf {
    PathBuf::from(raw.replace('/', "\\"))
}

// A full System32 path, because Windows looks for a bare program name in the app's own folder
// first, where a planted tasklist.exe could stand in for the real one.
fn hidden(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(
        windows_dir()
            .join("System32")
            .join(format!("{program}.exe")),
    );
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
    fn writes_steam_paths_with_backslashes() {
        assert_eq!(
            windows_path("c:/program files (x86)/steam"),
            PathBuf::from(r"c:\program files (x86)\steam")
        );
        assert_eq!(
            windows_path(r"D:\Games\Steam"),
            PathBuf::from(r"D:\Games\Steam")
        );
    }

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
