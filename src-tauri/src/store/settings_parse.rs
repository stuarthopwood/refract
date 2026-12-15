// Pure lazy-correction parsers and clamps for `settings.json`.
use std::collections::HashSet;

use serde_json::Value;

use super::{ApprovalMode, ChatWidth, SessionListCollapse, SessionReadout, SplitLayout};

/// Default session readout flags.
fn default_session_readout() -> SessionReadout {
    SessionReadout {
        changes: true,
        context_usage: true,
        turn_time: true,
        current_time: false,
        subagents: true,
        todo_progress: true,
        current_work: true,
    }
}

/// Reads each flag on its own, defaulting a missing or non-boolean one; a non-object row is
/// the whole default.
pub(super) fn parse_session_readout(value: Option<&Value>) -> SessionReadout {
    value
        .and_then(Value::as_object)
        .map(|o| {
            let flag =
                |key: &str, default: bool| o.get(key).and_then(Value::as_bool).unwrap_or(default);
            SessionReadout {
                changes: flag("changes", true),
                context_usage: flag("context-usage", true),
                turn_time: flag("turn-time", true),
                current_time: flag("current-time", false),
                subagents: flag("subagents", true),
                todo_progress: flag("todo-progress", true),
                current_work: flag("current-work", true),
            }
        })
        .unwrap_or_else(default_session_readout)
}

/// A malformed `split` (hand-edited or from another build) resets to `None`. Arrays are rejected
/// explicitly.
pub(super) fn parse_split_layout(value: &Value) -> Option<SplitLayout> {
    let object = value.as_object()?;
    let session_ids = object.get("sessionIds")?.as_array()?;
    if session_ids.len() != 2 {
        return None;
    }
    let first = session_ids[0].as_str()?;
    let second = session_ids[1].as_str()?;
    if first == second {
        return None;
    }
    let divider_percent = object.get("dividerPercent")?.as_f64()?;
    if !divider_percent.is_finite() || !(0.0..=100.0).contains(&divider_percent) {
        return None;
    }
    let focused_index = match object.get("focusedIndex")?.as_i64()? {
        0 => 0u8,
        1 => 1u8,
        _ => return None,
    };
    Some(SplitLayout {
        session_ids: [first.to_string(), second.to_string()],
        divider_percent,
        focused_index,
    })
}

/// The session list's order inside a Project group; the wire value is the lowercase name.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionSort {
    #[default]
    Recent,
    Name,
    Status,
}

impl SessionSort {
    /// An absent, mistyped or unknown value (an older file, or a newer build's order) is Recent.
    pub(crate) fn from_value(value: Option<&Value>) -> Self {
        match value.and_then(Value::as_str) {
            Some("name") => Self::Name,
            Some("status") => Self::Status,
            _ => Self::Recent,
        }
    }

    /// The IPC write path: an absent key is Recent, a known string is itself, anything else is `None`.
    pub(crate) fn from_wire(value: Option<&Value>) -> Option<Self> {
        match value {
            None => Some(Self::Recent),
            Some(Value::String(name)) => match name.as_str() {
                "recent" => Some(Self::Recent),
                "name" => Some(Self::Name),
                "status" => Some(Self::Status),
                _ => None,
            },
            Some(_) => None,
        }
    }
}

/// A malformed `sessionListCollapse` resets to the default; duplicate ids are de-duplicated (#735).
pub(super) fn default_session_list_collapse() -> SessionListCollapse {
    SessionListCollapse {
        collapsed_repository_ids: Vec::new(),
        archived_open: false,
        show_hidden: false,
        collapsed_parent_ids: Vec::new(),
        expanded_conversation_session_ids: Vec::new(),
        sort: SessionSort::Recent,
    }
}

/// De-dupes and caps an id list (`collapsedRepositoryIds`, `collapsedParentIds`), shared by disk
/// parser and IPC setter; `None` on a cap breach or non-string element.
pub(crate) const SESSION_LIST_COLLAPSE_MAX_IDS: usize = 1000;
pub(crate) const SESSION_LIST_COLLAPSE_MAX_ID_BYTES: usize = 256;

pub(crate) fn sanitize_collapsed_ids(ids_value: &[Value]) -> Option<Vec<String>> {
    if ids_value.len() > SESSION_LIST_COLLAPSE_MAX_IDS {
        return None;
    }
    let mut seen: HashSet<&str> = HashSet::with_capacity(ids_value.len());
    let mut ids: Vec<String> = Vec::with_capacity(ids_value.len());
    for id in ids_value {
        let id = id.as_str()?;
        if id.len() > SESSION_LIST_COLLAPSE_MAX_ID_BYTES {
            return None;
        }
        if seen.insert(id) {
            ids.push(id.to_string());
        }
    }
    Some(ids)
}

pub(super) fn parse_session_list_collapse(value: &Value) -> Option<SessionListCollapse> {
    let object = value.as_object()?;
    let ids_value = object.get("collapsedRepositoryIds")?.as_array()?;
    let collapsed_repository_ids = sanitize_collapsed_ids(ids_value)?;
    let archived_open = object.get("archivedOpen")?.as_bool()?;
    let show_hidden = object
        .get("showHidden")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    // Optional so a pre-#1862 file keeps its other collapse state; a malformed list only loses
    // the parent state.
    let collapsed_parent_ids = object
        .get("collapsedParentIds")
        .and_then(Value::as_array)
        .and_then(|ids| sanitize_collapsed_ids(ids))
        .unwrap_or_default();
    let expanded_conversation_session_ids = object
        .get("expandedConversationSessionIds")
        .and_then(Value::as_array)
        .and_then(|ids| sanitize_collapsed_ids(ids))
        .unwrap_or_default();
    Some(SessionListCollapse {
        collapsed_repository_ids,
        archived_open,
        show_hidden,
        collapsed_parent_ids,
        expanded_conversation_session_ids,
        sort: SessionSort::from_value(object.get("sort")),
    })
}

/// Named so the `settings.rs` default and this clamp's bounds cannot drift apart (#930).
pub(crate) const PULL_REQUESTS_LIST_WIDTH_PX_DEFAULT: i64 = 320;
pub(crate) const PULL_REQUESTS_LIST_WIDTH_PX_MIN: i64 = 280;
pub(crate) const PULL_REQUESTS_LIST_WIDTH_PX_MAX: i64 = 4000;

/// #930: clamps a corrupt/out-of-range value; the renderer enforces its own live min/50%-of-view max too.
pub(crate) fn clamp_pull_requests_list_width_px(value: i64) -> i64 {
    value.clamp(
        PULL_REQUESTS_LIST_WIDTH_PX_MIN,
        PULL_REQUESTS_LIST_WIDTH_PX_MAX,
    )
}

/// #930: one width for every Project; a missing or non-integer value is the default.
pub(super) fn parse_pull_requests_list_width_px(object: &serde_json::Map<String, Value>) -> i64 {
    object
        .get("pullRequestsListWidthPx")
        .and_then(Value::as_i64)
        .map(clamp_pull_requests_list_width_px)
        .unwrap_or(PULL_REQUESTS_LIST_WIDTH_PX_DEFAULT)
}

/// A corrupt value falls back to `ask`; `ApprovalMode` is a real enum.
pub(super) fn parse_approval_mode(object: &serde_json::Map<String, Value>) -> ApprovalMode {
    object
        .get("approvalMode")
        .and_then(|v| serde_json::from_value::<ApprovalMode>(v.clone()).ok())
        .unwrap_or(ApprovalMode::Ask)
}

pub(super) fn parse_chat_width(object: &serde_json::Map<String, Value>) -> ChatWidth {
    object
        .get("chatWidth")
        .and_then(|v| serde_json::from_value::<ChatWidth>(v.clone()).ok())
        .unwrap_or(ChatWidth::Full)
}

/// A custom theme id is kept only when non-empty and at most 48 characters.
pub(super) fn parse_custom_theme(object: &serde_json::Map<String, Value>) -> Option<String> {
    object
        .get("customTheme")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty() && id.len() <= 48)
        .map(str::to_string)
}

/// Whether a flattened sub-struct owns `key`, so `Settings` does not also keep it as an unknown key.
pub(super) fn is_flattened_key(key: &str) -> bool {
    super::director_strict::owns(key)
        || super::personal_agent_character::placements::owns(key)
        || super::voice::owns(key)
}
