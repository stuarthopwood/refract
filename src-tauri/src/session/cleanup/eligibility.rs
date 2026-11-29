// The date rules of Session cleanup (#476, FR-268, FR-272, FR-273). Pure: no clock, no I/O.
// `None` days is Never, and any timestamp that does not parse reads as "not due", so a damaged
// row is never archived or deleted on a guess.

use serde::Serialize;

use crate::store::registry::{Session, ARCHIVED_BY_CLEANUP};
use crate::usage::timeutil::{parse_iso_ms, DAY_MS};

/// Why an otherwise date-eligible Session was left alone. The wire strings are the
/// `CleanupSkipReason` union in `src/shared/model.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SkipReason {
    Personal,
    Deleting,
    Running,
    NeedsYou,
    OpenInPane,
    HasChildren,
    PrUnavailable,
    Uncommitted,
    Unpushed,
    Holder,
    Failed,
}

impl SkipReason {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Personal => "personal",
            Self::Deleting => "deleting",
            Self::Running => "running",
            Self::NeedsYou => "needs-you",
            Self::OpenInPane => "open-in-pane",
            Self::HasChildren => "has-children",
            Self::PrUnavailable => "pr-unavailable",
            Self::Uncommitted => "uncommitted",
            Self::Unpushed => "unpushed",
            Self::Holder => "holder",
            Self::Failed => "failed",
        }
    }
}

fn reached(now_ms: i64, from_ms: i64, days: u32) -> bool {
    now_ms >= from_ms.saturating_add(i64::from(days) * DAY_MS)
}

/// Whether the quiet period has passed since the Session's last activity. The merge date can only
/// push eligibility later, so this is the earliest a Session can ever be archive-due, and it
/// tells the plan which Sessions are worth a pull request lookup.
pub fn archive_window_open(session: &Session, now_ms: i64, days: Option<u32>) -> bool {
    let Some(days) = days else { return false };
    session.archived_at.is_none()
        && parse_iso_ms(&session.last_activity_at).is_some_and(|last| reached(now_ms, last, days))
}

/// Due from `max(merged_at, last_activity_at) + days`, never earlier, and only while unarchived.
pub fn archive_due(session: &Session, merged_at: &str, now_ms: i64, days: Option<u32>) -> bool {
    let Some(days) = days else { return false };
    if session.archived_at.is_some() {
        return false;
    }
    match (
        parse_iso_ms(merged_at),
        parse_iso_ms(&session.last_activity_at),
    ) {
        (Some(merged), Some(last)) => reached(now_ms, merged.max(last), days),
        _ => false,
    }
}

/// Only a Session cleanup itself archived, still archived, once `archived_at + days` has passed.
/// A hand-archived Session is never due.
pub fn delete_due(session: &Session, now_ms: i64, days: Option<u32>) -> bool {
    let Some(days) = days else { return false };
    session.archived_by.as_deref() == Some(ARCHIVED_BY_CLEANUP)
        && session
            .archived_at
            .as_deref()
            .and_then(parse_iso_ms)
            .is_some_and(|archived| reached(now_ms, archived, days))
}

#[cfg(test)]
#[path = "eligibility.test.rs"]
mod tests;
