use serde_json::Value;

use super::{NoticeLevel, NoticeSource};

/// OMP tags only the info-level prewalk notices; a warning or error carrying the tag is a failure that must stay in the generic row.
pub(super) fn from_frame(level: NoticeLevel, frame: &Value) -> Option<NoticeSource> {
    match (level, frame.get("source").and_then(Value::as_str)) {
        (NoticeLevel::Info, Some("prewalk")) => Some(NoticeSource::Prewalk),
        _ => None,
    }
}
