// The OS side of a checklist alarm. `checklist::alarms` decides when an alarm sounds; this
// shows it. The click opens the Session through the shared handler in `notifications::init`, which
// calls `reveal` when the notification carries an `itemId`.

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::checklist::alarms::{self, AlarmKind, AlarmSink, Clock, RaisedAlarm, SystemClock};
use crate::checklist::auto_run::AutoRunState;
use crate::checklist::launch_scan;
use crate::checklist::model::{Actor, Checklist};
use crate::checklist::run_sink::{RunOutcome, RunSink};
use crate::checklist::store::LiveSession;
use crate::checklist::time_box::iso;
use crate::checklist::tree_live::audience_live;
use crate::events::checklist::emit_checklist_update;
use crate::events::{emit, EventSink, CHECKLIST_ALARM, UI_REVEAL_CHECKLIST_ITEM};
use crate::ipc::checklist::AppHost;
use crate::ipc::checklist_item::scheduled_run_with;
use crate::ipc::AppState;

const MINUTE_MS: i64 = 60_000;

/// The line under the title: the step and how its time stands.
fn body(alarm: &RaisedAlarm, now_ms: i64) -> String {
    let words = match (alarm.kind, alarm.due_ms) {
        (AlarmKind::Due, _) => "Time is up".to_string(),
        (AlarmKind::Warning, Some(due)) => {
            // Rounded up so a warning a few seconds late never reads "0 min left".
            let minutes = ((due - now_ms).max(0) + MINUTE_MS - 1) / MINUTE_MS;
            format!("{} min left", minutes.max(1))
        }
        (AlarmKind::Warning, None) => "Almost due".to_string(),
    };
    format!("{}\n{words}", alarm.item_text)
}

/// While the window has focus the in-app toast shows instead, so the OS one would only repeat it.
fn should_notify(window_focused: bool) -> bool {
    !window_focused
}

/// The `checklist:alarm` body, which the panel turns into the in-app toast.
fn payload(alarm: &RaisedAlarm) -> serde_json::Value {
    let kind = match alarm.kind {
        AlarmKind::Warning => "warning",
        AlarmKind::Due => "due",
    };
    serde_json::json!({
        "sessionId": alarm.session_id,
        "checklistId": alarm.checklist_id,
        "itemId": alarm.item_id,
        "kind": kind,
        "text": alarm.item_text,
        "dueAt": alarm.due_ms.map(iso).unwrap_or_default(),
    })
}

/// Tells the renderer which step the clicked notification was about. The Session is already open.
pub fn reveal(app: &AppHandle, session_id: &str, item_id: &str) {
    emit(
        app,
        UI_REVEAL_CHECKLIST_ITEM,
        serde_json::json!({ "sessionId": session_id, "itemId": item_id }),
    );
}

#[derive(Clone)]
struct ShellSink {
    app: AppHandle,
    state: AppState,
}

impl ShellSink {
    async fn show(&self, alarm: &RaisedAlarm) {
        let focused = self
            .app
            .get_webview_window("main")
            .is_some_and(|w| w.is_focused().unwrap_or(false));
        if !should_notify(focused) {
            return;
        }
        let title = self
            .state
            .registry
            .lock()
            .await
            .get_session(&alarm.session_id)
            .map_or_else(|| "A Session".to_string(), |s| s.name.clone());
        let sounds = self
            .state
            .settings
            .lock()
            .await
            .session_notification_sounds();
        let mut notification = self
            .app
            .notification()
            .builder()
            .title(title)
            .body(body(alarm, SystemClock.now_ms()))
            .extra("sessionId", alarm.session_id.clone())
            .extra("itemId", alarm.item_id.clone());
        if sounds {
            notification = notification.sound("Reminder");
        }
        if let Err(err) = notification.show() {
            log::warn!("refract-tauri: failed to show checklist alarm notification: {err}");
        }
    }
}

impl AlarmSink for ShellSink {
    async fn live(&self, session_id: &str) -> Option<LiveSession> {
        // An archived Session is out of play: its steps neither alarm nor run.
        let known = self
            .state
            .registry
            .lock()
            .await
            .get_session(session_id)
            .is_some_and(|s| s.archived_at.is_none());
        LiveSession::check(
            session_id,
            |_| known,
            crate::ipc::sessions_lifecycle::delete_in_flight::is_deleting,
        )
        .ok()
    }

    fn raise(&self, alarm: RaisedAlarm) {
        emit(&self.app, CHECKLIST_ALARM, payload(&alarm));
        let sink = self.clone();
        tauri::async_runtime::spawn(async move { sink.show(&alarm).await });
    }

    async fn runs_changed(
        &self,
        session_id: &str,
        checklist: Checklist,
        runs: Vec<(String, AutoRunState)>,
    ) {
        let audience = audience_live(
            &self.state.registry,
            &self.state.session_manager,
            session_id,
        )
        .await;
        let events = EventSink::new(self.state.app_handle.clone(), self.state.registry.clone());
        emit_checklist_update(
            |payload| events.emit_checklist_update(payload),
            &audience,
            &checklist,
            &runs,
            Actor::Developer,
            false,
        );
    }
}

impl RunSink for ShellSink {
    async fn run(
        &self,
        session_id: &str,
        checklist_id: &str,
        item_id: &str,
        rev: u64,
    ) -> RunOutcome {
        let host = AppHost { state: &self.state };
        scheduled_run_with(&host, session_id, checklist_id, item_id, rev).await
    }
}

/// Starts the one scheduler task for the app. It runs while the window is minimised or hidden.
/// The launch scan comes first, so a run that fell due while the app was closed is found.
pub fn spawn(app: AppHandle, state: AppState) {
    let store = state.session_manager.checklists().clone();
    tauri::async_runtime::spawn(async move {
        let ids: Vec<String> = state
            .registry
            .lock()
            .await
            .snapshot()
            .sessions
            .iter()
            .filter(|s| s.archived_at.is_none())
            .map(|s| s.id.clone())
            .collect();
        let sink = ShellSink { app, state };
        launch_scan::scan(&store, &sink, ids).await;
        alarms::run(store, SystemClock, sink).await;
    });
}

#[cfg(test)]
#[path = "checklist_alarm.test.rs"]
mod tests;
