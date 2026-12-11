// `checklist.itemMessage`: the developer's ask, value or "complete this step" for one item. The
// state change and the send record are stored before the turn goes out, so a turn that reaches the
// transcript always finds its record; a refused send undoes both.

use std::future::Future;

use serde_json::{json, Value};

use super::checklist::{live_session, refusal, store_error, AppHost, Host};
use super::{arg_str, invalid_argument, IpcError};
use crate::checklist::alarms::{Clock, SystemClock};
use crate::checklist::auto_run::{self, checklist_json, run_states};
use crate::checklist::auto_run_ops::settle_run_now;
use crate::checklist::item_message::prepare;
use crate::checklist::model::{Actor, ChecklistFile, SendAction, TimerEntry, Trigger};
use crate::checklist::records::{clear_resolved, refuse_complete, remove_send_record};
use crate::checklist::run_sink::RunOutcome;
use crate::checklist::store::StoreError;
use crate::checklist::timers::{find_entry, restore_entry};
use crate::events::checklist::emit_checklist_update;
use crate::session::agent::{outcome_name, MessageDelivery};
use crate::session::AgentError;

/// The Session's agent, which `Host` does not need for the panel's own edits.
pub trait ItemHost: Host {
    /// Whether the Session has an agent to send to. A Session never opened since launch has no
    /// entry yet, so one is made for it; `deliver` then starts it if its stop reason allows.
    fn has_agent(&self, id: &str) -> impl Future<Output = bool> + Send;
    /// Sends the finished turn text; an agent that vanished since `has_agent` is an error. `steer`
    /// interrupts a busy target instead of queueing behind its turn.
    fn deliver(
        &self,
        id: &str,
        text: String,
        steer: bool,
    ) -> impl Future<Output = Result<MessageDelivery, AgentError>> + Send;
}

fn action_of(name: &str) -> Option<SendAction> {
    match name {
        "ask" => Some(SendAction::Ask),
        "value" => Some(SendAction::Value),
        "complete" => Some(SendAction::Complete),
        _ => None,
    }
}

/// The Session the turn goes to: the item's assignee while it is still a member of the home's tree,
/// otherwise the panel's own Session, so a step whose Manager was ended or moved out is still
/// answered.
fn recipient_of(
    file: &ChecklistFile,
    checklist_id: &str,
    item_id: &str,
    members: &[String],
    panel: &str,
) -> String {
    file.active
        .as_ref()
        .filter(|l| l.id == checklist_id)
        .and_then(|l| l.items.iter().find(|i| i.id == item_id))
        .and_then(|i| i.assignee.as_deref())
        .filter(|assignee| members.iter().any(|m| m == assignee))
        .unwrap_or(panel)
        .to_string()
}

/// One item action. Every action needs a live agent: with none, a value is saved through
/// `checklist.mutate` instead, so nothing is stored here for a turn that cannot be sent. The turn
/// goes to the item's assignee when it has one, otherwise to the panel's own Session. The assignee
/// is read again in the store closure that records the turn, so the record and the recipient agree
/// even when the Director reassigns the step between the checks. `trigger` and `steer` are set by
/// a scheduled run and Run now; the button passes `None` and `false`.
#[allow(clippy::too_many_arguments)]
pub async fn item_message_with(
    host: &impl ItemHost,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    base_rev: u64,
    action: SendAction,
    text: Option<String>,
    trigger: Option<Trigger>,
    steer: bool,
) -> Result<Value, IpcError> {
    send_item(
        host,
        session_id,
        checklist_id,
        item_id,
        base_rev,
        action,
        text,
        trigger,
        steer,
        None,
    )
    .await
}

/// A scheduled run's turn: "complete this step", steered into a busy agent. The scheduler only
/// learns how it went. A refusal (the step is no longer one to run, or an agent change is unseen)
/// is `Failed` like a send that did not go out, so the step reads Missed and is never retried.
pub async fn scheduled_run_with(
    host: &impl ItemHost,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    rev: u64,
) -> RunOutcome {
    let sent = item_message_with(
        host,
        session_id,
        checklist_id,
        item_id,
        rev,
        SendAction::Complete,
        None,
        Some(Trigger::Scheduled),
        true,
    )
    .await;
    match sent {
        Ok(out) if out.get("error").is_none() => {
            if out["delivery"] == outcome_name(MessageDelivery::Held) {
                RunOutcome::Held
            } else {
                RunOutcome::Sent
            }
        }
        _ => RunOutcome::Failed,
    }
}

/// `checklist.runNow`: the same "complete this step" turn the scheduler sends, started by the
/// developer, steered into a busy turn. The step's run is re-armed and stamped as run at `now_ms`
/// in the write that records the turn, so no scheduler pass can see it unsent and Missed no longer
/// shows; a refused send puts the step's timers back as they were.
pub async fn run_now_with(
    host: &impl ItemHost,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    base_rev: u64,
    now_ms: i64,
) -> Result<Value, IpcError> {
    send_item(
        host,
        session_id,
        checklist_id,
        item_id,
        base_rev,
        SendAction::Complete,
        None,
        Some(Trigger::RunNow),
        true,
        Some(now_ms),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn send_item(
    host: &impl ItemHost,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    base_rev: u64,
    action: SendAction,
    text: Option<String>,
    trigger: Option<Trigger>,
    steer: bool,
    run_now_ms: Option<i64>,
) -> Result<Value, IpcError> {
    let home = host.home_of(session_id).await;
    let live = live_session(host, &home).await?;
    let audience = host.audience(&home).await;
    let probe = {
        let (list, item) = (checklist_id.to_string(), item_id.to_string());
        let (members, panel) = (audience.clone(), session_id.to_string());
        host.store()
            .read(&live, move |file| {
                recipient_of(file, &list, &item, &members, &panel)
            })
            .await
            .map_err(|e| store_error(e, session_id))?
    };
    if !host.has_agent(&probe).await {
        return Err(IpcError::new(
            "agent-not-running",
            "This Session has no live agent to receive the message",
        ));
    }
    let (wanted, item) = (checklist_id.to_string(), item_id.to_string());
    let (members, panel) = (audience.clone(), session_id.to_string());
    let emit = host.emitter();
    let prepared = host
        .store()
        .apply_detached_then(
            live,
            move |file| {
                let recipient = recipient_of(file, &wanted, &item, &members, &panel);
                let out = prepare(
                    file,
                    &wanted,
                    &item,
                    base_rev,
                    action,
                    text.as_deref(),
                    &recipient,
                    trigger,
                )?;
                clear_resolved(file);
                let timers_before = run_now_ms.map(|now_ms| {
                    let before = find_entry(file, &wanted, &item).cloned();
                    settle_run_now(file, &wanted, &item, now_ms);
                    before
                });
                let runs = run_states(&out.checklist, file, auto_run::now_ms());
                Ok((out, recipient, timers_before, runs))
            },
            move |(out, _, _, runs)| {
                if out.changed {
                    emit_checklist_update(
                        &emit,
                        &audience,
                        &out.checklist,
                        runs,
                        Actor::Developer,
                        false,
                    );
                }
            },
        )
        .await;
    let (prepared, target, timers_before, runs) = match prepared {
        Ok(prepared) => prepared,
        Err(StoreError::Op(e)) => return refusal(host, &home, &e).await,
        Err(other) => return Err(store_error(other, session_id)),
    };
    match host.deliver(&target, prepared.text.clone(), steer).await {
        Ok(delivery) => Ok(json!({
            "delivery": outcome_name(delivery),
            "checklist": checklist_json(&prepared.checklist, &runs),
        })),
        Err(err) => {
            // `prompt-failed` tells the panel the value is saved; `restore-failed` says the undo itself failed, so the item may not be as it was.
            let refused = IpcError::new("prompt-failed", err.message);
            match undo_send(
                host,
                session_id,
                &home,
                checklist_id,
                item_id,
                action,
                &prepared,
                timers_before,
            )
            .await
            {
                Ok(()) => Err(refused),
                Err(undo) => Err(IpcError::new(
                    "restore-failed",
                    format!(
                        "{} The item could not be restored: {}",
                        refused.message, undo.message
                    ),
                )),
            }
        }
    }
}

/// A refused send leaves no record. A refused "complete" also gives the item its status back;
/// a refused value keeps the value, which was the developer's own edit.
#[allow(clippy::too_many_arguments)]
async fn undo_send(
    host: &impl ItemHost,
    session_id: &str,
    home: &str,
    checklist_id: &str,
    item_id: &str,
    action: SendAction,
    prepared: &crate::checklist::item_message::Prepared,
    timers_before: Option<Option<TimerEntry>>,
) -> Result<(), IpcError> {
    let live = live_session(host, home).await?;
    let emit = host.emitter();
    let audience = host.audience(home).await;
    let (checklist_id, item_id) = (checklist_id.to_string(), item_id.to_string());
    let (rev, text) = (prepared.rev, prepared.text.clone());
    host.store()
        .apply_detached_then(
            live,
            move |file| {
                if action == SendAction::Complete {
                    let restored = refuse_complete(file, &item_id);
                    if let Some(before) = timers_before {
                        restore_entry(file, &checklist_id, &item_id, before);
                    }
                    let restored = restored
                        .then(|| {
                            file.active.clone().map(|list| {
                                let runs = run_states(&list, file, auto_run::now_ms());
                                (list, runs)
                            })
                        })
                        .flatten();
                    return Ok(restored);
                }
                remove_send_record(file, &checklist_id, &item_id, rev, action, &text);
                Ok(None)
            },
            move |restored| {
                if let Some((list, runs)) = restored {
                    emit_checklist_update(&emit, &audience, list, runs, Actor::Developer, false);
                }
            },
        )
        .await
        .map_err(|err| {
            log::warn!("checklist: could not undo a refused item send: {err:?}");
            store_error(err, session_id)
        })?;
    Ok(())
}

impl ItemHost for AppHost<'_> {
    async fn has_agent(&self, id: &str) -> bool {
        let manager = &self.state.session_manager;
        if self.is_deleting(id) {
            return false;
        }
        // An existing agent that is stopped for a refused reason, crashed or archived is refused here
        // too, so no item is written for a send that cannot start it.
        if let Some(agent) = manager.get_agent(id) {
            return !agent.checklist_send_refused().await;
        }
        let session = self.state.registry.lock().await.get_session(id).cloned();
        let Some(session) = session else {
            return false;
        };
        if session.archived_at.is_some() {
            return false;
        }
        // An entry is made only for a Session the send would start; a crashed one stays without
        // one, so the send is refused before any item write.
        let crashed = crate::session::termination::resolve_termination_for(&session, false)
            .await
            .terminated_unexpectedly;
        if !super::sessions_agent::can_auto_start(None, crashed) {
            return false;
        }
        // The Session record keeps no stop reason, so a missing worktree is read from disk; the
        // entry it leaves is the stopped one a passive open leaves.
        !manager
            .get_or_create_agent(id)
            .checklist_send_refused()
            .await
    }
    async fn deliver(
        &self,
        id: &str,
        text: String,
        steer: bool,
    ) -> Result<MessageDelivery, AgentError> {
        match self.state.session_manager.get_agent(id) {
            Some(agent) if steer => agent.send_checklist_item_steered(text).await,
            Some(agent) => agent.send_checklist_item(text).await,
            None => Err(AgentError::new(
                "agent-not-running",
                "This Session has no live agent to receive the message",
            )),
        }
    }
}

pub fn register(d: &mut super::Dispatcher) {
    d.register("checklist.itemMessage", checklist_item_message);
    d.register("checklist.runNow", checklist_run_now);
}

fn checklist_run_now(state: super::AppState, args: Vec<Value>) -> super::HandlerFuture {
    Box::pin(async move {
        let (Some(session_id), Some(checklist_id), Some(item_id), Some(base_rev)) = (
            arg_str(&args, 0),
            arg_str(&args, 1),
            arg_str(&args, 2),
            args.get(3).and_then(Value::as_u64),
        ) else {
            return Err(invalid_argument(
                "checklist.runNow expects (sessionId, checklistId, itemId, baseRev)",
            ));
        };
        let host = AppHost { state: &state };
        let now_ms = SystemClock.now_ms();
        run_now_with(&host, session_id, checklist_id, item_id, base_rev, now_ms).await
    })
}

fn checklist_item_message(state: super::AppState, mut args: Vec<Value>) -> super::HandlerFuture {
    Box::pin(async move {
        const SHAPE: &str = "checklist.itemMessage expects (sessionId, checklistId, itemId, baseRev, action, text?)";
        let text = match args.get_mut(5).map(Value::take) {
            None | Some(Value::Null) => None,
            Some(Value::String(text)) => Some(text),
            Some(_) => return Err(invalid_argument(SHAPE)),
        };
        let (Some(session_id), Some(checklist_id), Some(item_id), Some(base_rev), Some(action)) = (
            arg_str(&args, 0),
            arg_str(&args, 1),
            arg_str(&args, 2),
            args.get(3).and_then(Value::as_u64),
            arg_str(&args, 4).and_then(action_of),
        ) else {
            return Err(invalid_argument(SHAPE));
        };
        let host = AppHost { state: &state };
        item_message_with(
            &host,
            session_id,
            checklist_id,
            item_id,
            base_rev,
            action,
            text,
            None,
            false,
        )
        .await
    })
}

#[cfg(test)]
#[path = "checklist_item.test.rs"]
mod tests;

#[cfg(test)]
#[path = "checklist_item_run_now.test.rs"]
mod run_now_tests;

#[cfg(test)]
#[path = "checklist_item_host.test.rs"]
mod host_tests;
