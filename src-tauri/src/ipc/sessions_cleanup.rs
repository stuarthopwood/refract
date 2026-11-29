// IPC handlers for Session cleanup (#476, FR-270 to FR-274): `sessions.cleanupPreview`,
// `sessions.cleanupRun` and `sessions.cleanupLast`. The summary event is posted by `run_cleanup`.
use serde_json::Value;

use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::session::cleanup::run::now_ms;
use crate::session::cleanup::{
    build_plan, is_running, run_cleanup, try_begin, CleanupIds, Trigger,
};

/// The run caps from `contracts/ipc.md`: at most this many ids per list, each at most this long.
const MAX_IDS: usize = 200;
const MAX_ID_BYTES: usize = 256;

pub fn register(d: &mut Dispatcher) {
    d.register("sessions.cleanupPreview", sessions_cleanup_preview);
    d.register("sessions.cleanupRun", sessions_cleanup_run);
    d.register("sessions.cleanupLast", sessions_cleanup_last);
}

fn cleanup_running() -> IpcError {
    IpcError::new(
        "cleanup-running",
        "A session cleanup is already running. Wait for it to finish, then try again.",
    )
}

fn serialise<T: serde::Serialize>(value: &T) -> Result<Value, IpcError> {
    serde_json::to_value(value).map_err(|err| IpcError::new("git-failed", err.to_string()))
}

fn id_list(object: &serde_json::Map<String, Value>, key: &str) -> Result<Vec<String>, IpcError> {
    let list = object.get(key).and_then(Value::as_array).ok_or_else(|| {
        invalid_argument(format!("sessions.cleanupRun expects `{key}` as an array"))
    })?;
    if list.len() > MAX_IDS {
        return Err(invalid_argument(format!(
            "sessions.cleanupRun accepts at most {MAX_IDS} ids in `{key}`"
        )));
    }
    list.iter()
        .map(|item| match item.as_str() {
            Some(id) if !id.is_empty() && id.len() <= MAX_ID_BYTES => Ok(id.to_string()),
            _ => Err(invalid_argument(format!(
                "sessions.cleanupRun expects every id in `{key}` to be a string of 1 to {MAX_ID_BYTES} bytes"
            ))),
        })
        .collect()
}

fn parse_run_args(args: &[Value]) -> Result<CleanupIds, IpcError> {
    let object = args.first().and_then(Value::as_object).ok_or_else(|| {
        invalid_argument(
            "sessions.cleanupRun expects { archiveIds: string[], deleteIds: string[] }",
        )
    })?;
    Ok(CleanupIds {
        archive: id_list(object, "archiveIds")?,
        delete: id_list(object, "deleteIds")?,
    })
}

/// A dry run. Its one write is `deleteListed`, which is what lets a scheduled run delete (FR-273).
pub fn sessions_cleanup_preview(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        if is_running() {
            return Err(cleanup_running());
        }
        let settings = state.settings.lock().await.get().session_cleanup;
        let plan = build_plan(&state, settings, now_ms()).await;
        if settings.delete_after_days.is_some() && !settings.delete_listed {
            let value = state
                .settings
                .lock()
                .await
                .set_delete_listed(true)
                .await
                .map_err(|err| IpcError::new("git-failed", err.to_string()))?;
            let value_json = serialise(&value)?;
            state.session_manager.emit_settings_changed(&value_json);
        }
        serialise(&plan)
    })
}

/// The confirmed **Clean up now**: main re-checks every id, so the preview is only a request.
pub fn sessions_cleanup_run(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let ids = parse_run_args(&args)?;
        let guard = try_begin().ok_or_else(cleanup_running)?;
        let summary = run_cleanup(&state, &guard, ids, Trigger::Manual).await;
        serialise(&summary)
    })
}

pub fn sessions_cleanup_last(state: AppState, _args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        Ok(state
            .settings
            .lock()
            .await
            .session_cleanup_last()
            .unwrap_or(Value::Null))
    })
}

#[cfg(test)]
#[path = "sessions_cleanup.test.rs"]
mod tests;
