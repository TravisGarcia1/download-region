// Outside the Store package, Windows starts Download Region at sign-in from the current user's
// Run key. It is written for this user only, even when the app runs as administrator, so it never
// starts for other accounts on the PC. The installer's uninstaller removes the same value.

#[cfg(windows)]
mod imp {
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};

    use crate::BACKGROUND;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const NAME: &str = "Download Region";

    fn user() -> RegKey {
        RegKey::predef(HKEY_CURRENT_USER)
    }

    // Task Manager and Windows Settings turn a startup entry off by writing a value under
    // StartupApproved whose first byte is odd. They leave the Run value itself in place.
    fn turned_off_in_windows() -> bool {
        user()
            .open_subkey(APPROVED)
            .and_then(|key| key.get_raw_value(NAME))
            .is_ok_and(|value| value.bytes.first().is_some_and(|byte| byte & 1 == 1))
    }

    fn command() -> Option<String> {
        let exe = std::env::current_exe().ok()?;
        Some(format!("\"{}\" {BACKGROUND}", exe.display()))
    }

    // On only when the entry starts this copy of the app, so a reinstall in another folder
    // rewrites it.
    fn on() -> bool {
        let registered = user()
            .open_subkey(RUN)
            .and_then(|key| key.get_value::<String, _>(NAME));
        registered.ok() == command() && !turned_off_in_windows()
    }

    fn register(wanted: bool) {
        let Ok((run, _)) = user().create_subkey(RUN) else {
            return;
        };
        match command() {
            Some(command) if wanted => {
                let _ = run.set_value(NAME, &command);
            }
            _ => {
                let _ = run.delete_value(NAME);
            }
        }
        if let Ok(approved) = user().open_subkey_with_flags(APPROVED, KEY_READ | KEY_WRITE) {
            let _ = approved.delete_value(NAME);
        }
    }

    // A startup entry someone turned off in Windows stays off until they turn the setting on again
    // in this app, so starting the app never overrides their choice.
    pub fn sync(wanted: bool, asked: bool) -> bool {
        if wanted && !asked && turned_off_in_windows() {
            return false;
        }
        if wanted != on() {
            register(wanted);
        }
        on()
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn sync(_wanted: bool, _asked: bool) -> bool {
        false
    }
}

pub use imp::sync;
