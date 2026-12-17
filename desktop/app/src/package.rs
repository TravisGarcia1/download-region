// What changes when the app runs from its Microsoft Store package. Inside the package Windows keeps
// the app's registry writes private, so starting at sign-in goes through the package's startup
// task, and notifications must come from the package's own app id.

#[cfg(windows)]
mod imp {
    use windows::ApplicationModel::Activation::ActivationKind;
    use windows::ApplicationModel::{AppInstance, Package, StartupTask, StartupTaskState};
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::{HSTRING, Result};

    pub fn packaged() -> bool {
        Package::Current().is_ok()
    }

    pub fn started_at_sign_in() -> bool {
        AppInstance::GetActivatedEventArgs()
            .and_then(|args| args.Kind())
            .is_ok_and(|kind| kind == ActivationKind::StartupTask)
    }

    pub fn start_at_sign_in(wanted: bool) -> Result<bool> {
        let task = StartupTask::GetAsync(&HSTRING::from(STARTUP_TASK))?.join()?;
        let state = match (wanted, task.State()?) {
            (true, StartupTaskState::Disabled) => task.RequestEnableAsync()?.join()?,
            (false, StartupTaskState::Enabled) => {
                task.Disable()?;
                StartupTaskState::Disabled
            }
            (_, state) => state,
        };
        Ok(state == StartupTaskState::Enabled || state == StartupTaskState::EnabledByPolicy)
    }

    pub fn notify(title: &str, body: &str) -> Result<()> {
        let xml = XmlDocument::new()?;
        xml.LoadXml(&HSTRING::from(toast_xml(title, body)))?;
        let toast = ToastNotification::CreateToastNotification(&xml)?;
        ToastNotificationManager::CreateToastNotifier()?.Show(&toast)
    }

    // Must match the TaskId in msix/AppxManifest.xml.
    const STARTUP_TASK: &str = "DownloadRegionAtSignIn";

    fn toast_xml(title: &str, body: &str) -> String {
        format!(
            r#"<toast launch="open"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#,
            escape(title),
            escape(body)
        )
    }

    fn escape(text: &str) -> String {
        text.chars()
            .map(|c| match c {
                '&' => "&amp;".to_owned(),
                '<' => "&lt;".to_owned(),
                '>' => "&gt;".to_owned(),
                '"' => "&quot;".to_owned(),
                '\'' => "&apos;".to_owned(),
                c => c.to_string(),
            })
            .collect()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn escapes_text_inside_the_toast() {
            assert_eq!(
                toast_xml("A <b>", "Tom & \"Jerry's\""),
                r#"<toast launch="open"><visual><binding template="ToastGeneric"><text>A &lt;b&gt;</text><text>Tom &amp; &quot;Jerry&apos;s&quot;</text></binding></visual></toast>"#
            );
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::io::{Error, Result};

    pub fn packaged() -> bool {
        false
    }

    pub fn started_at_sign_in() -> bool {
        false
    }

    pub fn start_at_sign_in(_: bool) -> Result<bool> {
        Err(Error::other("only the Windows package starts at sign-in"))
    }

    pub fn notify(_: &str, _: &str) -> Result<()> {
        Err(Error::other("only the Windows package sends notifications"))
    }
}

pub use imp::{notify, packaged, start_at_sign_in, started_at_sign_in};
