// The mode a new root Session starts in, and whether the one-time notice about it was shown. Child
// module of `settings.rs` for the size cap.
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};
use crate::session::working_mode::WorkingMode;

pub(super) const KEY: &str = "defaultWorkingMode";
pub(super) const NOTICE_KEY: &str = "defaultModeNoticeSeen";

/// Both settings travel flat in `Settings`, under their own keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DefaultModeSettings {
    /// Director until the developer picks another; never Away.
    #[serde(rename = "defaultWorkingMode", default = "default_mode")]
    pub mode: WorkingMode,
    /// Whether the "New Sessions start in Director mode" notice was already shown.
    #[serde(rename = "defaultModeNoticeSeen", default)]
    pub notice_seen: bool,
    /// Whether the picker key was ever written. Until it is, the one-time upgrade check may still
    /// carry omp's old plan-on-startup switch over; it is not part of the wire or the renderer's concern.
    #[serde(skip)]
    pub picker_written: bool,
}

impl Default for DefaultModeSettings {
    fn default() -> Self {
        Self {
            mode: default_mode(),
            notice_seen: false,
            picker_written: false,
        }
    }
}

fn default_mode() -> WorkingMode {
    WorkingMode::Director
}

/// Away is never persisted, so it is not a valid default.
pub fn is_valid_default(mode: WorkingMode) -> bool {
    mode != WorkingMode::Away
}

/// An absent, unknown or `away` stored mode reads as Director; an absent flag reads as unseen.
pub(super) fn parse(object: &Map<String, Value>) -> DefaultModeSettings {
    let stored = object
        .get(KEY)
        .and_then(|v| serde_json::from_value::<WorkingMode>(v.clone()).ok())
        .filter(|mode| is_valid_default(*mode));
    DefaultModeSettings {
        mode: stored.unwrap_or_else(default_mode),
        notice_seen: object
            .get(NOTICE_KEY)
            .and_then(Value::as_bool)
            .unwrap_or(false),
        picker_written: object.contains_key(KEY),
    }
}

/// The picker key stays absent from the file until the picker (or the upgrade check) writes it, so
/// "never written" survives unrelated settings saves.
pub(super) fn write(map: &mut Map<String, Value>, settings: &DefaultModeSettings) {
    if settings.picker_written {
        map.insert(
            KEY.to_string(),
            serde_json::to_value(settings.mode).expect("a mode serialises"),
        );
    }
    map.insert(NOTICE_KEY.to_string(), Value::Bool(settings.notice_seen));
}

impl SettingsStore {
    /// `settings.setDefaultWorkingMode(mode)`: refuses Away; applies to Sessions that start afterwards.
    pub async fn set_default_working_mode(
        &mut self,
        mode: WorkingMode,
    ) -> std::io::Result<Settings> {
        if !is_valid_default(mode) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Away cannot be the default mode",
            ));
        }
        let next = Settings {
            default_working_mode: DefaultModeSettings {
                mode,
                picker_written: true,
                ..self.data.default_working_mode.clone()
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Records that the first-Director notice was shown; Rust-owned, with no IPC setter.
    pub async fn mark_default_mode_notice_seen(&mut self) -> std::io::Result<Settings> {
        let next = Settings {
            default_working_mode: DefaultModeSettings {
                notice_seen: true,
                ..self.data.default_working_mode.clone()
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn scratch_dir() -> std::path::PathBuf {
        let dir = crate::test_scratch::path(format!("default-mode-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    #[tokio::test]
    async fn unwritten_settings_read_as_director_and_an_unseen_notice() {
        let store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        let got = store.get().default_working_mode;
        assert_eq!(got.mode, WorkingMode::Director);
        assert!(!got.notice_seen);
        let wire = serde_json::to_value(store.get()).unwrap();
        assert_eq!(wire[KEY], json!("director"));
        assert_eq!(wire[NOTICE_KEY], json!(false));
    }

    #[tokio::test]
    async fn a_chosen_mode_and_the_notice_flag_round_trip_and_survive_each_others_rewrite() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store
            .set_default_working_mode(WorkingMode::Grill)
            .await
            .unwrap();
        store.mark_default_mode_notice_seen().await.unwrap();
        store
            .set_default_working_mode(WorkingMode::Plan)
            .await
            .unwrap();

        let reopened = SettingsStore::open(&dir).await.unwrap();
        let got = reopened.get().default_working_mode;
        assert_eq!(got.mode, WorkingMode::Plan);
        assert!(got.notice_seen);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!("plan"));
        assert_eq!(reopened.serialize_for_disk()[NOTICE_KEY], json!(true));
        assert!(!reopened.get().extra.contains_key(KEY));
        assert!(!reopened.get().extra.contains_key(NOTICE_KEY));
    }

    #[tokio::test]
    async fn away_is_refused_and_leaves_the_stored_mode_alone() {
        let mut store = SettingsStore::open(&scratch_dir().await).await.unwrap();
        store
            .set_default_working_mode(WorkingMode::Interactive)
            .await
            .unwrap();
        assert!(store
            .set_default_working_mode(WorkingMode::Away)
            .await
            .is_err());
        assert_eq!(
            store.get().default_working_mode.mode,
            WorkingMode::Interactive
        );
    }

    #[tokio::test]
    async fn an_invalid_stored_mode_reads_as_director() {
        for raw in [json!("away"), json!("nonsense"), json!(3), json!(null)] {
            let dir = scratch_dir().await;
            let file = serde_json::to_string(&json!({ KEY: raw })).unwrap();
            tokio::fs::write(dir.join("settings.json"), file)
                .await
                .unwrap();
            let store = SettingsStore::open(&dir).await.unwrap();
            assert_eq!(
                store.get().default_working_mode.mode,
                WorkingMode::Director,
                "{raw}"
            );
        }
    }

    #[tokio::test]
    async fn the_picker_key_stays_off_disk_until_it_is_written() {
        let dir = scratch_dir().await;
        let mut store = SettingsStore::open(&dir).await.unwrap();
        store.mark_default_mode_notice_seen().await.unwrap();
        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(!reopened.get().default_working_mode.picker_written);
        assert!(reopened.serialize_for_disk().get(KEY).is_none());

        store
            .set_default_working_mode(WorkingMode::Director)
            .await
            .unwrap();
        let reopened = SettingsStore::open(&dir).await.unwrap();
        assert!(reopened.get().default_working_mode.picker_written);
        assert_eq!(reopened.serialize_for_disk()[KEY], json!("director"));
    }
}
