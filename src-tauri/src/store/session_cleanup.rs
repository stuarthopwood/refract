// Session cleanup settings (#476, FR-269): when merged-PR Sessions are archived and archived
// ones deleted. Child module of `settings.rs` for the size cap (#806). `None` means Never.
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "sessionCleanup";
/// The persisted last-run summary has no `Settings` field: it rides in `extra`, and survives saves.
const LAST_KEY: &str = "sessionCleanupLast";

pub const ARCHIVE_CHOICES: [u32; 5] = [1, 3, 7, 14, 30];
pub const DELETE_CHOICES: [u32; 5] = [7, 14, 30, 60, 90];
pub const DEFAULT_ARCHIVE_DAYS: u32 = 7;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionCleanup {
    pub archive_after_days: Option<u32>,
    pub delete_after_days: Option<u32>,
    /// Set by the dry-run listing, so a scheduled run may delete only what the user has seen.
    pub delete_listed: bool,
}

impl Default for SessionCleanup {
    fn default() -> Self {
        Self {
            archive_after_days: Some(DEFAULT_ARCHIVE_DAYS),
            delete_after_days: None,
            delete_listed: false,
        }
    }
}

pub fn valid_archive_days(days: Option<u32>) -> bool {
    days.is_none_or(|d| ARCHIVE_CHOICES.contains(&d))
}

pub fn valid_delete_days(days: Option<u32>) -> bool {
    days.is_none_or(|d| DELETE_CHOICES.contains(&d))
}

/// An explicit `null` is Never; a missing, non-numeric or out-of-range value is the default.
fn read_days(
    inner: &Map<String, Value>,
    key: &str,
    allowed: &[u32],
    default: Option<u32>,
) -> Option<u32> {
    match inner.get(key) {
        Some(Value::Null) => None,
        Some(value) => value
            .as_u64()
            .and_then(|days| u32::try_from(days).ok())
            .filter(|days| allowed.contains(days))
            .map_or(default, Some),
        None => default,
    }
}

pub(super) fn parse(object: &Map<String, Value>) -> SessionCleanup {
    let defaults = SessionCleanup::default();
    let Some(inner) = object.get(KEY).and_then(Value::as_object) else {
        return defaults;
    };
    SessionCleanup {
        archive_after_days: read_days(
            inner,
            "archiveAfterDays",
            &ARCHIVE_CHOICES,
            defaults.archive_after_days,
        ),
        delete_after_days: read_days(
            inner,
            "deleteAfterDays",
            &DELETE_CHOICES,
            defaults.delete_after_days,
        ),
        delete_listed: inner
            .get("deleteListed")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    }
}

pub(super) fn write(map: &mut Map<String, Value>, cleanup: SessionCleanup) {
    map.insert(KEY.to_string(), json!(cleanup));
}

impl SettingsStore {
    /// `settings.setSessionCleanup`: the caller has validated both periods. Changing the delete
    /// period clears `delete_listed`, so a new period has to be listed again before it deletes.
    pub async fn set_session_cleanup(
        &mut self,
        archive_after_days: Option<u32>,
        delete_after_days: Option<u32>,
    ) -> std::io::Result<Settings> {
        let current = self.data.session_cleanup;
        let next = Settings {
            session_cleanup: SessionCleanup {
                archive_after_days,
                delete_after_days,
                delete_listed: current.delete_listed
                    && current.delete_after_days == delete_after_days,
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// The only write `sessions.cleanupPreview` makes; the renderer cannot set it (FR-274).
    /// `period` is the delete period the listed plan used: it is re-checked here under the
    /// settings lock, so a period changed while the plan was built cannot be marked as listed.
    /// Returns the new settings, or `None` when nothing needed writing.
    pub async fn mark_delete_listed(
        &mut self,
        period: Option<u32>,
    ) -> std::io::Result<Option<Settings>> {
        let current = self.data.session_cleanup;
        if period.is_none() || current.delete_after_days != period || current.delete_listed {
            return Ok(None);
        }
        let next = Settings {
            session_cleanup: SessionCleanup {
                delete_listed: true,
                ..current
            },
            ..self.data.clone()
        };
        self.persist_whole(next).await.map(Some)
    }

    /// The last run that did something, as the JSON the renderer reads.
    pub fn session_cleanup_last(&self) -> Option<Value> {
        self.data.extra.get(LAST_KEY).cloned()
    }

    pub async fn set_session_cleanup_last(&mut self, summary: Value) -> std::io::Result<Settings> {
        let mut next = self.data.clone();
        next.extra.insert(LAST_KEY.to_string(), summary);
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "session_cleanup.test.rs"]
mod tests;
