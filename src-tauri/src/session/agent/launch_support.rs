// Launch helpers shared by `launch.rs`, `conversations.rs` and `requests.rs`, split out to stay under the 600-line cap.

use serde_json::{json, Value};

use crate::omp::director_tools::ToolProfile;
use crate::omp::process::{ApprovalMode as ProcApprovalMode, OmpProcess, OmpProcessOptions};
use crate::omp::token_guard::rules::PeerNotice;
use crate::store::registry::Session;
use crate::store::session_kind::SessionKind;
use crate::store::settings::ApprovalMode;

use super::{SessionAgent, DEFAULT_REQUEST_TIMEOUT_MS, MAX_MESSAGE_PAGES, MESSAGES_PAGE_SIZE};

/// The tool profile this launch uses. A Manager's row decides, so every launch and relaunch keeps it
/// whatever mode the Session was left in; any other Session follows its working mode.
pub(super) async fn launch_tool_profile(
    agent: &SessionAgent,
    session: &Session,
    strict: bool,
) -> ToolProfile {
    if session.manager {
        return ToolProfile::Manager;
    }
    crate::session::working_mode::profile_for_launch(agent, strict).await
}

/// The host tools this launch registers: the Session's depth and Manager flag, and the saved
/// automatic-handoff setting, so `refract_handoff` follows what the developer chose.
pub(super) async fn launch_tool_access(
    agent: &SessionAgent,
    session: &Session,
) -> crate::agent_tools::ToolAccess {
    let mut access = {
        let registry = agent.registry.lock().await;
        crate::agent_tools::ToolAccess::for_session(&registry.snapshot().sessions, &session.id)
    };
    access.auto_handoff = agent.settings.lock().await.get().auto_handoff;
    access
}

/// `RegistryStoreError` has no `Display` impl, so its message is mapped by hand here.
pub(super) fn registry_store_error_message(
    err: crate::store::registry::RegistryStoreError,
) -> String {
    match err {
        crate::store::registry::RegistryStoreError::Registry(e) => e.message,
        crate::store::registry::RegistryStoreError::Io(e) => e.to_string(),
    }
}

pub(super) fn to_process_mode(mode: ApprovalMode) -> ProcApprovalMode {
    match mode {
        ApprovalMode::Ask => ProcApprovalMode::Ask,
        ApprovalMode::AskAndRemember => ProcApprovalMode::AskAndRemember,
        ApprovalMode::EditFreely => ProcApprovalMode::EditFreely,
        ApprovalMode::Auto => ProcApprovalMode::Auto,
    }
}

/// Which optional blocks the Session rules file carries: the `gh stack` block (#1867), the
/// persona staffing block (#2675) and the Personal Agent line; also the Manager's persona name for `--agent-name`.
pub(super) async fn apply_rule_flags(
    agent: &SessionAgent,
    session: &Session,
    opts: &mut OmpProcessOptions,
) {
    let (stack_setting, personas) = {
        let settings = agent.settings.lock().await;
        let settings = settings.get();
        (
            settings.stacked_pull_requests,
            settings.agent_personas.enabled,
        )
    };
    opts.stacked_prs = crate::github::gh_stack_state::stack_rules_enabled(
        stack_setting,
        &crate::github::gh_stack_state::state(crate::github::gh_stack_state::runtime()).await,
    );
    opts.staff_names = personas;
    opts.agent_name = manager_agent_name(agent).await;
    opts.peer_notice = peer_notice_for_launch(agent, session).await;
}

/// Pure so the kind table is testable without a launch. A Project Session gets no name while the
/// switch is off or no Personal Agent is registered.
fn peer_notice_for(
    session: &Session,
    personal_name: Option<&str>,
    messageable: bool,
) -> PeerNotice {
    match session.kind {
        SessionKind::Personal => PeerNotice::PersonalAgent {
            name: session.name.clone(),
            messageable,
        },
        SessionKind::Project => PeerNotice::Project {
            personal_name: personal_name.filter(|_| messageable).map(str::to_string),
        },
    }
}

/// Reads the live registry and switch, so a rename or a toggle applies from the next launch.
async fn peer_notice_for_launch(agent: &SessionAgent, session: &Session) -> Option<PeerNotice> {
    let messageable = agent.settings.lock().await.get().personal_agent_messageable;
    let registry = agent.registry.lock().await;
    let personal_name = registry.personal_session().map(|s| s.name.as_str());
    Some(peer_notice_for(session, personal_name, messageable))
}

/// The `taskName` of the persona a Manager works under, held again on this launch; `None` for a
/// Session with no stored persona or with personas off.
pub(super) async fn manager_agent_name(agent: &SessionAgent) -> Option<String> {
    let manager = agent.tool_manager()?;
    let persona = manager.reclaim_manager_persona(agent.session_id()).await?;
    Some(persona.task_name)
}

/// Also bounds approval-dialog target strings in `agent::requests`.
pub(super) fn truncate(s: &str, max_len: usize) -> String {
    s.chars().take(max_len).collect()
}

/// Checked before `switch_session`, so a missing conversation file fails with a testable message.
pub(super) async fn assert_conversation_file_exists(file: &str) -> Result<(), String> {
    if tokio::fs::metadata(file).await.is_err() {
        return Err(format!("Conversation file missing: {file}"));
    }
    Ok(())
}

/// Windows paths compare case-insensitively; both sides are already absolute, so no canonicalisation.
pub(super) fn verify_reattach(expected_file: &str, state: &Value) -> Result<(), String> {
    let session_file = state
        .get("sessionFile")
        .and_then(Value::as_str)
        .unwrap_or("");
    if session_file.to_lowercase() != expected_file.to_lowercase() {
        return Err(format!("Reattach verification failed: sessionFile mismatch (expected {expected_file}, got {session_file})"));
    }
    let message_count = state
        .get("messageCount")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if message_count <= 0 {
        return Err(format!("Reattach verification failed: messageCount is {message_count}, expected greater than 0"));
    }
    Ok(())
}

/// Builds the one-time notice for a message count that dropped on reattach, or `None` if it did not drop.
/// The count is re-baselined, not treated as a failure; the caller shows the notice once.
pub(super) fn reattach_rebaseline_notice(session: &Session, state: &Value) -> Option<String> {
    let last_message_count = session.last_message_count?;
    let message_count = state
        .get("messageCount")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if message_count >= last_message_count {
        return None;
    }
    Some(format!(
        "This conversation reconnected with {message_count} messages, down from the {last_message_count} last seen; the aborted or unsent trailing messages from before it stopped may account for the difference."
    ))
}

/// Lets the fetch logic run against a fake requester instead of a real `omp` process in tests.
trait MessagesPageRequester {
    async fn request_frame(&self, cmd: Value, timeout_ms: u64) -> Result<Value, String>;
}

impl MessagesPageRequester for OmpProcess {
    async fn request_frame(&self, cmd: Value, timeout_ms: u64) -> Result<Value, String> {
        self.request(cmd, timeout_ms)
            .await
            .map_err(|err| err.to_string())
    }
}

/// Pages through messages, falling back to one plain `get_messages` call if the first page fails.
/// Never fails outright; an incomplete fetch returns what was already collected.
pub(super) async fn fetch_all_messages(proc: &OmpProcess) -> (Vec<Value>, bool) {
    fetch_all_messages_core(proc).await
}

async fn fetch_all_messages_core<R: MessagesPageRequester>(proc: &R) -> (Vec<Value>, bool) {
    let mut all: Vec<Value> = Vec::new();
    let mut cursor: Option<String> = None;
    for page in 0..MAX_MESSAGE_PAGES {
        let mut cmd = json!({ "type": "get_messages_page", "limit": MESSAGES_PAGE_SIZE });
        if let Some(cursor) = &cursor {
            cmd["cursor"] = Value::String(cursor.clone());
        }
        let res = match proc.request_frame(cmd, DEFAULT_REQUEST_TIMEOUT_MS).await {
            Ok(res) => res,
            Err(_) if page == 0 => return fallback_to_get_messages_core(proc).await,
            Err(_) => return (all, false),
        };
        if res.get("success").and_then(Value::as_bool) != Some(true) {
            if page == 0 {
                return fallback_to_get_messages_core(proc).await;
            }
            return (all, false);
        }
        let data = res.get("data");
        let messages = data
            .and_then(|d| d.get("messages"))
            .and_then(Value::as_array);
        let total_messages = data
            .and_then(|d| d.get("totalMessages"))
            .and_then(Value::as_u64);
        let (Some(messages), Some(total_messages)) = (messages, total_messages) else {
            if page == 0 {
                return fallback_to_get_messages_core(proc).await;
            }
            return (all, false);
        };
        let next_cursor = data
            .and_then(|d| d.get("nextCursor"))
            .and_then(Value::as_str)
            .map(str::to_string);
        if next_cursor.is_some() && (messages.is_empty() || next_cursor == cursor) {
            return (all, false);
        }
        all.extend(messages.iter().cloned());
        if all.len() as u64 >= total_messages {
            return (all, true);
        }
        let Some(next_cursor) = next_cursor else {
            return (all, false);
        };
        cursor = Some(next_cursor);
    }
    (all, false)
}

async fn fallback_to_get_messages_core<R: MessagesPageRequester>(proc: &R) -> (Vec<Value>, bool) {
    let res = match proc
        .request_frame(
            json!({ "type": "get_messages" }),
            DEFAULT_REQUEST_TIMEOUT_MS,
        )
        .await
    {
        Ok(res) => res,
        Err(_) => return (Vec::new(), false),
    };
    let messages = res
        .get("data")
        .and_then(|d| d.get("messages"))
        .and_then(Value::as_array);
    if res.get("success").and_then(Value::as_bool) != Some(true) || messages.is_none() {
        return (Vec::new(), false);
    }
    (messages.unwrap().clone(), true)
}

/// Probes `set_ask_dialog`, once per process. Any failure means the `select` fallback for the process lifetime (#572).
/// The caller shows any notice after the history merge, or the merge drops it.
pub(super) async fn send_set_ask_dialog(agent: &SessionAgent, proc: &OmpProcess) -> bool {
    let enabled = match proc
        .request(
            json!({ "type": "set_ask_dialog", "enabled": true }),
            DEFAULT_REQUEST_TIMEOUT_MS,
        )
        .await
    {
        Ok(response) => {
            response
                .get("success")
                .and_then(Value::as_bool)
                .unwrap_or(false)
                && response
                    .get("data")
                    .and_then(|data| data.get("enabled"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
        }
        Err(_) => false,
    };
    agent.state.lock().await.ask_dialog_enabled = enabled;
    enabled
}

/// Asks OMP for delta `message_update` frames (#518); the transcript builder accumulates them. Only an echoed
/// `messageUpdates: "delta"` counts: an older OMP ignores the option and keeps sending full snapshots, which
/// the builder also handles, so a refusal needs no notice.
pub(super) async fn enable_message_deltas(proc: &OmpProcess) -> bool {
    enable_message_deltas_core(proc).await
}

async fn enable_message_deltas_core<R: MessagesPageRequester>(proc: &R) -> bool {
    let response = proc
        .request_frame(
            json!({ "type": "set_event_filter", "events": null, "messageUpdates": "delta" }),
            DEFAULT_REQUEST_TIMEOUT_MS,
        )
        .await;
    let enabled = response.is_ok_and(|res| {
        res.get("success").and_then(Value::as_bool) == Some(true)
            && res
                .get("data")
                .and_then(|data| data.get("messageUpdates"))
                .and_then(Value::as_str)
                == Some("delta")
    });
    if !enabled {
        log::info!(
            "SessionAgent: OMP did not accept delta message updates; streaming full snapshots"
        );
    }
    enabled
}

/// Notice shown when `send_set_ask_dialog` resolved `enabled: false` (#572). Call it after the history merge.
pub(super) async fn append_ask_dialog_unavailable_notice(agent: &SessionAgent, enabled: bool) {
    if enabled {
        return;
    }
    agent
        .append_notice(
            "This version of the agent can't show its questions together, so they arrive one at a time."
                .to_string(),
            "info",
        )
        .await;
}

#[cfg(test)]
#[path = "launch_support.test.rs"]
mod tests;

#[cfg(test)]
#[path = "launch_support_peer_notice.test.rs"]
mod peer_notice_tests;
