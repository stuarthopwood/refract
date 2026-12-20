// The Personal Agent character's tap on a Session (spec 152, T325): turns the status watch and a few
// text-free frame types into `AvatarSignal`s. A Project Session never gets a tap. No frame text, tool
// name or error text is read: only the frame's type and two enum-like fields.

use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::watch;

use super::agent::{SessionAgent, SessionStatus};
use super::SessionManager;
use crate::avatar::driver::{AvatarDriver, AvatarSignal};
use crate::store::registry::{RegistryStore, Session};

/// How often silent Sessions are checked for sleep and expired reactions. Sleep is 300 s away, so a
/// coarse beat is enough.
const TICK: Duration = Duration::from_secs(5);

/// Starts following a Personal Agent Session's status; a no-op for a Project Session or a missing
/// manager. The task holds no reference to the agent, so it ends when the agent is dropped.
pub(super) fn start(agent: &SessionAgent) {
    let Some(manager) = agent.tool_manager() else {
        return;
    };
    let driver = manager.avatar().clone();
    let registry = agent.tool_registry().clone();
    let session_id = agent.session_id().to_owned();
    let status = agent.subscribe_status();
    let manager = Arc::downgrade(&manager);
    // Settled here, not in the task, so a Personal Session is tracked before any frame can flow. A
    // contended registry falls back to the task.
    let known = registry
        .try_lock()
        .ok()
        .map(|store| is_personal_in(&store, &session_id));
    match known {
        Some(false) => return,
        // Runs under get_or_create_agent's agents lock, which orders it against remove_agent.
        Some(true) => driver.track(&session_id, Instant::now()),
        None => {}
    }
    // `tauri`'s runtime, not `tokio::spawn`: agents are also created where no runtime is current.
    tauri::async_runtime::spawn(async move {
        if known == Some(true) || settle_deferred(&manager, &registry, &session_id).await {
            run(driver, session_id, status, TICK, Instant::now).await;
        }
    });
}

fn is_personal_in(store: &RegistryStore, session_id: &str) -> bool {
    store
        .get_session(session_id)
        .is_some_and(Session::is_personal)
}

/// Contended-registry path: tracks only a Personal Session whose agent is still registered, so a
/// concurrent removal is not undone.
async fn settle_deferred(
    manager: &Weak<SessionManager>,
    registry: &tokio::sync::Mutex<RegistryStore>,
    session_id: &str,
) -> bool {
    let personal = {
        let store = registry.lock().await;
        is_personal_in(&store, session_id)
    };
    personal
        && manager
            .upgrade()
            .is_some_and(|manager| manager.track_avatar_if_live(session_id))
}

/// Seeds the pose from the current status (the watch only reports changes), then feeds each status
/// change to the driver until the agent is gone, and untracks the Session on the way out. The caller
/// has already tracked it: tracking here would undo a `remove_agent` that ran first. `clock` is
/// injected so a test can move time without waiting 300 s.
pub(super) async fn run(
    driver: Arc<AvatarDriver>,
    session_id: String,
    mut status: watch::Receiver<SessionStatus>,
    tick: Duration,
    clock: impl Fn() -> Instant,
) {
    // A frame can land between `start` and this task running; its pose is newer than the status.
    if driver.state(&session_id).is_none() {
        let initial = *status.borrow_and_update();
        driver.signal(&session_id, AvatarSignal::StatusChanged(initial), clock());
    }
    let mut ticker = tokio::time::interval_at(tokio::time::Instant::now() + tick, tick);
    loop {
        tokio::select! {
            changed = status.changed() => {
                if changed.is_err() {
                    break;
                }
                let current = *status.borrow_and_update();
                driver.signal(&session_id, AvatarSignal::StatusChanged(current), clock());
            }
            _ = ticker.tick() => driver.tick(clock()),
        }
    }
    // No generation check: Session ids are never reused, so this cannot untrack a successor.
    driver.untrack(&session_id);
}

/// The signal a live OMP frame carries, if any. Status changes come from the watch, so only the finer
/// poses are read here.
pub(super) fn signal_for_frame(frame_type: &str, frame: &Value) -> Option<AvatarSignal> {
    match frame_type {
        "tool_execution_start" => Some(AvatarSignal::ToolRunning),
        "message_update" => frame
            .get("assistantMessageEvent")
            .and_then(|event| event.get("type"))
            .and_then(Value::as_str)
            .filter(|kind| kind.starts_with("thinking_"))
            .map(|_| AvatarSignal::Thinking),
        "message_end" => (frame.pointer("/message/stopReason").and_then(Value::as_str)
            == Some("error"))
        .then_some(AvatarSignal::TurnError),
        "prompt_result" => (frame.get("status").and_then(Value::as_str) == Some("error"))
            .then_some(AvatarSignal::TurnError),
        _ => None,
    }
}

/// Cheap for any Session: the driver ignores one it does not track.
pub(super) fn on_frame(agent: &SessionAgent, frame_type: &str, frame: &Value) {
    let Some(signal) = signal_for_frame(frame_type, frame) else {
        return;
    };
    if let Some(manager) = agent.tool_manager() {
        manager
            .avatar()
            .signal(agent.session_id(), signal, Instant::now());
    }
}

#[cfg(test)]
#[path = "avatar_tap.test.rs"]
mod tests;
