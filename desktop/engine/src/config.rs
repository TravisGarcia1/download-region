use std::fmt;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use crate::vdf::{self, VdfError};

const CHOSEN_KEY: &str = "CellIDServerOverride";
const STEAM_PICK_KEY: &str = "CurrentCellID";
const BACKUP_EXTENSION: &str = "vdf.downloadregion-backup";

static WRITING: Mutex<()> = Mutex::new(());

#[derive(Debug, Default, PartialEq, Eq)]
pub struct RegionSetting {
    pub chosen: Option<u32>,
    pub steam_pick: Option<u32>,
}

#[derive(Debug)]
pub enum ConfigError {
    Io(io::Error),
    Vdf(VdfError),
    NotSaved,
    NoBackup,
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "could not read or write Steam's config.vdf: {e}"),
            Self::Vdf(e) => e.fmt(f),
            Self::NotSaved => f.write_str("the new region did not read back from config.vdf"),
            Self::NoBackup => f.write_str(
                "Download Region has not changed Steam's region on this PC, so there is nothing to restore",
            ),
        }
    }
}

impl std::error::Error for ConfigError {}

impl From<io::Error> for ConfigError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<VdfError> for ConfigError {
    fn from(e: VdfError) -> Self {
        Self::Vdf(e)
    }
}

pub fn read(path: &Path) -> Result<RegionSetting, ConfigError> {
    let text = fs::read_to_string(path)?;
    Ok(parse(&text)?)
}

fn parse(text: &str) -> Result<RegionSetting, VdfError> {
    let cell = |key| -> Result<Option<u32>, VdfError> {
        Ok(vdf::read_steam_value(text, key)?
            .and_then(|v| v.parse().ok())
            .filter(|&c| c != 0))
    };
    Ok(RegionSetting {
        chosen: cell(CHOSEN_KEY)?,
        steam_pick: cell(STEAM_PICK_KEY)?,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    Region(u32),
    Original,
}

pub fn check(path: &Path, change: Change) -> Result<(), ConfigError> {
    let text = fs::read_to_string(path)?;
    updated(path, &text, change).map(|_| ())
}

// Steam rewrites config.vdf from memory many times a minute while it runs, so callers must
// only apply a change while Steam is closed. The first change keeps a copy of the original.
// Changes from this process go one at a time, so two can never share a temp file or read a
// half-written config.vdf.
pub fn apply(path: &Path, change: Change) -> Result<(), ConfigError> {
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let text = fs::read_to_string(path)?;
    let (updated, expected) = updated(path, &text, change)?;
    if parse(&updated)?.chosen != expected {
        return Err(ConfigError::NotSaved);
    }
    save(path, &text, &updated)?;
    if read(path)?.chosen == expected {
        Ok(())
    } else {
        Err(ConfigError::NotSaved)
    }
}

fn updated(path: &Path, text: &str, change: Change) -> Result<(String, Option<u32>), ConfigError> {
    match change {
        Change::Region(cell) => Ok((vdf::write_steam_number(text, CHOSEN_KEY, cell)?, Some(cell))),
        Change::Original => {
            let original = original(path)?;
            let updated = match original {
                Some(cell) => vdf::write_steam_number(text, CHOSEN_KEY, cell)?,
                None => vdf::remove_steam_number(text, CHOSEN_KEY)?,
            };
            Ok((updated, original))
        }
    }
}

// Only the region comes back from the backup. Restoring the whole file would also roll back
// every other setting Steam has saved since.
pub fn original(path: &Path) -> Result<Option<u32>, ConfigError> {
    match fs::read_to_string(path.with_extension(BACKUP_EXTENSION)) {
        Ok(backup) => Ok(parse(&backup)?.chosen),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Err(ConfigError::NoBackup),
        Err(e) => Err(e.into()),
    }
}

fn save(path: &Path, original: &str, updated: &str) -> io::Result<()> {
    let backup = path.with_extension(BACKUP_EXTENSION);
    if !backup.exists() {
        replace(&backup, original)?;
    }
    replace(path, updated)
}

fn replace(path: &Path, text: &str) -> io::Result<()> {
    let mut temp = path.as_os_str().to_owned();
    temp.push(format!(".downloadregion-{}.tmp", std::process::id()));
    let temp = PathBuf::from(temp);
    let written = File::create(&temp).and_then(|mut file| {
        file.write_all(text.as_bytes())?;
        file.sync_all()
    });
    let result = written.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = include_str!("../tests/fixtures/config.vdf");

    struct Scratch(PathBuf);

    impl std::ops::Deref for Scratch {
        type Target = Path;

        fn deref(&self) -> &Path {
            &self.0
        }
    }

    impl AsRef<Path> for Scratch {
        fn as_ref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            if let Some(dir) = self.0.parent() {
                let _ = fs::remove_dir_all(dir);
            }
        }
    }

    fn scratch(name: &str) -> Scratch {
        let dir =
            std::env::temp_dir().join(format!("downloadregion-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.vdf");
        fs::write(&path, CONFIG).unwrap();
        Scratch(path)
    }

    #[test]
    fn reads_both_cells() {
        assert_eq!(
            read(&scratch("read")).unwrap(),
            RegionSetting {
                chosen: Some(1),
                steam_pick: Some(2)
            }
        );
    }

    #[test]
    fn changes_from_two_threads_never_collide() {
        let path = scratch("together");
        std::thread::scope(|threads| {
            for cell in [5, 6] {
                let path: &Path = &path;
                threads.spawn(move || {
                    for _ in 0..200 {
                        apply(path, Change::Region(cell)).unwrap();
                    }
                });
            }
        });
        assert!(matches!(read(&path).unwrap().chosen, Some(5 | 6)));
        assert_eq!(leftovers(&path), Vec::<String>::new());
    }

    fn leftovers(path: &Path) -> Vec<String> {
        fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| Path::new(name).extension().is_some_and(|e| e == "tmp"))
            .collect()
    }

    #[test]
    fn writes_and_keeps_the_first_original() {
        let path = scratch("write");
        apply(&path, Change::Region(31)).unwrap();
        apply(&path, Change::Region(52)).unwrap();
        assert_eq!(read(&path).unwrap().chosen, Some(52));
        assert_eq!(
            fs::read_to_string(path.with_extension(BACKUP_EXTENSION)).unwrap(),
            CONFIG
        );
        assert_eq!(leftovers(&path), Vec::<String>::new());
    }

    #[test]
    fn restores_only_the_original_region() {
        let path = scratch("restore");
        apply(&path, Change::Region(31)).unwrap();
        let later = fs::read_to_string(&path).unwrap().replace(
            "\"TimeCellIDSet\"\t\t\"1780000000\"",
            "\"TimeCellIDSet\"\t\t\"1790000000\"",
        );
        fs::write(&path, &later).unwrap();
        apply(&path, Change::Original).unwrap();
        assert_eq!(read(&path).unwrap().chosen, Some(1));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            later.replace(
                "\"CellIDServerOverride\"\t\t\"31\"",
                "\"CellIDServerOverride\"\t\t\"1\""
            )
        );
    }

    #[test]
    fn restores_no_choice_by_removing_the_setting() {
        let path = scratch("restore-none");
        let without = CONFIG.replace("\t\t\t\t\"CellIDServerOverride\"\t\t\"1\"\n", "");
        fs::write(&path, &without).unwrap();
        apply(&path, Change::Region(31)).unwrap();
        apply(&path, Change::Original).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), without);
    }

    #[test]
    fn has_nothing_to_restore_before_the_first_change() {
        let path = scratch("restore-unchanged");
        assert!(matches!(
            check(&path, Change::Original),
            Err(ConfigError::NoBackup)
        ));
        assert!(matches!(
            apply(&path, Change::Original),
            Err(ConfigError::NoBackup)
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), CONFIG);
    }

    #[test]
    fn a_failed_replace_leaves_no_temp_file() {
        let path = scratch("failed");
        let blocked = path.with_extension("blocked");
        fs::create_dir_all(blocked.join("inside")).unwrap();
        assert!(replace(&blocked, "text").is_err());
        assert_eq!(leftovers(&path), Vec::<String>::new());
    }

    #[test]
    fn leaves_a_broken_file_untouched() {
        let path = scratch("broken");
        fs::write(&path, "\"InstallConfigStore\" {").unwrap();
        assert!(matches!(
            apply(&path, Change::Region(31)),
            Err(ConfigError::Vdf(VdfError::Malformed))
        ));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "\"InstallConfigStore\" {"
        );
        assert!(!path.with_extension(BACKUP_EXTENSION).exists());
    }

    #[test]
    fn treats_zero_as_no_choice() {
        let text = CONFIG.replace(
            "\"CellIDServerOverride\"\t\t\"1\"",
            "\"CellIDServerOverride\"\t\t\"0\"",
        );
        assert_eq!(parse(&text).unwrap().chosen, None);
    }
}
