// IPC for the checklist panel: `checklist.get` and `checklist.mutate`. The Session id comes from
// the renderer, so it is checked against the registry before the store sees it.

use std::future::Future;
use std::sync::Arc;

use serde_json::{json, Value};

use super::{arg_str, invalid_argument, not_found, AppState, Dispatcher, HandlerFuture, IpcError};
use crate::checklist::auto_run::{self, checklist_json, run_states};
use crate::checklist::create::{check_request_id, record_request, recorded_ids};
use crate::checklist::developer_ops::apply_developer;
use crate::checklist::model::Actor;
use crate::checklist::ops::{decode_op, ChecklistError, ErrorCode};
use crate::checklist::records::clear_resolved;
use crate::checklist::result::message;
use crate::checklist::store::{ChecklistStore, LiveSession, StoreError};
use crate::checklist::tree_live::{audience_live, resolve_live};
use crate::events::checklist::emit_checklist_update;

/// Everything the handlers need from the app, so tests supply a fake.
pub trait Host: Send + Sync {
    fn store(&self) -> &Arc<ChecklistStore>;
    fn is_live(&self, id: &str) -> impl Future<Output = bool> + Send;
    fn is_deleting(&self, id: &str) -> bool;
    /// The Session whose file `id`'s panel shows: the Director's home for a member of its tree,
    /// else `id` itself.
    fn home_of(&self, id: &str) -> impl Future<Output = String> + Send;
    /// Every Session to tell about a write to `owner`'s file.
    fn audience(&self, owner: &str) -> impl Future<Output = Vec<String>> + Send;
    /// `checklist:update`, as an owned sender so it can run on the store's task after the write.
    fn emitter(&self) -> impl Fn(Value) + Send + 'static + use<Self>;
}

pub(super) fn store_error(error: StoreError, session_id: &str) -> IpcError {
    match error {
        StoreError::UnknownSession | StoreError::Tombstoned | StoreError::SessionDeleting => {
            not_found(format!("Session not found: {session_id}"))
        }
        StoreError::StoreUnsupported => IpcError::new(
            "store-unsupported",
            "The checklist file was written by a newer version",
        ),
        StoreError::StoreFailed(_) | StoreError::Op(_) => {
            IpcError::new("store-failed", "The checklist could not be saved")
        }
    }
}

pub(super) async fn live_session(host: &impl Host, id: &str) -> Result<LiveSession, IpcError> {
    let live = host.is_live(id).await;
    LiveSession::check(id, |_| live, |id| host.is_deleting(id)).map_err(|e| store_error(e, id))
}

async fn active_of(host: &impl Host, session_id: &str) -> Result<Value, IpcError> {
    let live = live_session(host, session_id).await?;
    host.store()
        .read(&live, |file| {
            file.active.as_ref().map_or(Value::Null, |list| {
                checklist_json(list, &run_states(list, file, auto_run::now_ms()))
            })
        })
        .await
        .map_err(|e| store_error(e, session_id))
}

/// `checklist.get`: the active checklist (`null` when the Session has none) and whether the agent
/// was refused the checklist tool, so the panel can say so without a second call.
pub async fn get_with(host: &impl Host, session_id: &str) -> Result<Value, IpcError> {
    let home = host.home_of(session_id).await;
    let checklist = active_of(host, &home).await?;
    Ok(json!({
        "checklist": checklist,
        "toolUnavailable": host.store().tool_unavailable(session_id),
    }))
}

/// A refused change is data for the panel, not a transport failure: it carries the checklist as it
/// stands so the panel can resync without another call.
pub(super) async fn refusal(
    host: &impl Host,
    owner: &str,
    err: &ChecklistError,
) -> Result<Value, IpcError> {
    Ok(json!({
        "error": { "code": err.code.as_str(), "message": message(err.code) },
        "checklist": active_of(host, owner).await?,
    }))
}

/// `checklist.mutate`: one developer op. A repeated `request_id` returns the current checklist
/// without applying again.
pub async fn mutate_with(
    host: &impl Host,
    session_id: &str,
    checklist_id: &str,
    base_rev: u64,
    request_id: Option<String>,
    op: &Value,
) -> Result<Value, IpcError> {
    let home = host.home_of(session_id).await;
    let live = live_session(host, &home).await?;
    if let Err(e) = check_request_id(request_id.as_deref(), false) {
        return refusal(host, &home, &e).await;
    }
    let op = match decode_op(op) {
        Ok(op) => op,
        Err(e) => return refusal(host, &home, &e).await,
    };
    let wanted = checklist_id.to_string();
    let emit = host.emitter();
    let audience = host.audience(&home).await;
    let outcome = host
        .store()
        .apply_detached_then(
            live,
            move |file| {
                let list = match file.active.as_mut() {
                    Some(list) if list.id == wanted => list,
                    _ => {
                        return Err(ChecklistError::field(
                            ErrorCode::InvalidInput,
                            "checklistId",
                        ))
                    }
                };
                if request_id
                    .as_deref()
                    .is_some_and(|id| recorded_ids(list, id).is_some())
                {
                    let list = list.clone();
                    let runs = run_states(&list, file, auto_run::now_ms());
                    return Ok((list, runs, false, None));
                }
                let applied = apply_developer(list, base_rev, &op)?;
                let mut next = applied.checklist;
                if let Some(id) = request_id.as_deref() {
                    let rev = next.rev;
                    record_request(&mut next, id, rev, applied.added_ids);
                }
                applied.reconciled.rearm_timers(file, &wanted);
                file.active = Some(next.clone());
                clear_resolved(file);
                let runs = run_states(&next, file, auto_run::now_ms());
                Ok((next, runs, true, applied.reconciled.cleared))
            },
            move |(list, runs, wrote, _)| {
                if *wrote {
                    emit_checklist_update(&emit, &audience, list, runs, Actor::Developer, false);
                }
            },
        )
        .await;
    match outcome {
        Ok((list, runs, _, cleared)) => {
            let mut out = checklist_json(&list, &runs);
            if let Some(reason) = cleared {
                out["autoRunCleared"] = json!(reason);
            }
            Ok(out)
        }
        Err(StoreError::Op(e)) => refusal(host, &home, &e).await,
        Err(other) => Err(store_error(other, session_id)),
    }
}

pub(crate) struct AppHost<'a> {
    pub(crate) state: &'a AppState,
}

impl<'a> Host for AppHost<'a> {
    fn store(&self) -> &Arc<ChecklistStore> {
        self.state.session_manager.checklists()
    }
    async fn is_live(&self, id: &str) -> bool {
        self.state.registry.lock().await.get_session(id).is_some()
    }
    fn is_deleting(&self, id: &str) -> bool {
        super::sessions_lifecycle::delete_in_flight::is_deleting(id)
    }
    async fn home_of(&self, id: &str) -> String {
        resolve_live(&self.state.registry, &self.state.session_manager, id)
            .await
            .map_or_else(|| id.to_string(), |tree| tree.home_id)
    }
    async fn audience(&self, owner: &str) -> Vec<String> {
        audience_live(&self.state.registry, &self.state.session_manager, owner).await
    }
    fn emitter(&self) -> impl Fn(Value) + Send + 'static + use<'a> {
        let events = crate::events::EventSink::new(
            self.state.app_handle.clone(),
            self.state.registry.clone(),
        );
        move |payload| events.emit_checklist_update(payload)
    }
}

pub fn register(d: &mut Dispatcher) {
    d.register("checklist.get", checklist_get);
    d.register("checklist.mutate", checklist_mutate);
    super::checklist_item::register(d);
    super::checklist_snooze::register(d);
}

fn checklist_get(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let Some(session_id) = arg_str(&args, 0) else {
            return Err(invalid_argument("checklist.get expects (sessionId)"));
        };
        get_with(&AppHost { state: &state }, session_id).await
    })
}

fn checklist_mutate(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        const SHAPE: &str =
            "checklist.mutate expects (sessionId, checklistId, baseRev, requestId?, op)";
        let (Some(session_id), Some(checklist_id), Some(base_rev)) = (
            arg_str(&args, 0),
            arg_str(&args, 1),
            args.get(2).and_then(Value::as_u64),
        ) else {
            return Err(invalid_argument(SHAPE));
        };
        let request_id = match args.get(3) {
            None | Some(Value::Null) => None,
            Some(Value::String(id)) => Some(id.clone()),
            Some(_) => return Err(invalid_argument(SHAPE)),
        };
        let Some(op) = args.get(4) else {
            return Err(invalid_argument(SHAPE));
        };
        let host = AppHost { state: &state };
        mutate_with(&host, session_id, checklist_id, base_rev, request_id, op).await
    })
}

#[cfg(test)]
#[path = "checklist.test.rs"]
mod tests;
