use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use super::*;
use crate::checklist::model::{Checklist, ChecklistFile, ItemStatus};
use crate::checklist::records::has_send_record;
use crate::checklist::store::{ChecklistStore, LiveSession};
use crate::checklist::test_support::{checklist, developer_item, item};

pub(super) struct FakeHost {
    pub(super) store: Arc<ChecklistStore>,
    _dir: tempfile::TempDir,
    agent: bool,
    reply: Mutex<Result<MessageDelivery, &'static str>>,
    /// The checklist file as it was when `deliver` ran, to prove store-before-send.
    seen_at_send: Mutex<Option<ChecklistFile>>,
    emits: Arc<Mutex<Vec<Value>>>,
    /// Set once `deliver` has run, so the undo that follows finds the Session gone.
    vanish_on_deliver: bool,
    gone: AtomicBool,
    /// The Director's home and every Session sharing its list; `None` keeps each Session's own.
    tree: Option<(String, Vec<String>)>,
    /// The Sessions with a live agent; `None` gives every Session one when `agent` is set.
    live_agents: Option<Vec<String>>,
    /// Every Session `deliver` was called for, in order.
    pub(super) delivered_to: Mutex<Vec<String>>,
    /// The `steer` flag of every `deliver` call, in order.
    pub(super) steered: Mutex<Vec<bool>>,
}

impl Host for FakeHost {
    fn store(&self) -> &Arc<ChecklistStore> {
        &self.store
    }
    async fn is_live(&self, _id: &str) -> bool {
        !self.gone.load(Ordering::SeqCst)
    }
    fn is_deleting(&self, _id: &str) -> bool {
        false
    }
    async fn home_of(&self, id: &str) -> String {
        self.tree
            .as_ref()
            .map_or_else(|| id.to_string(), |(home, _)| home.clone())
    }
    async fn audience(&self, owner: &str) -> Vec<String> {
        self.tree
            .as_ref()
            .map_or_else(|| vec![owner.to_string()], |(_, members)| members.clone())
    }
    fn emitter(&self) -> impl Fn(Value) + Send + 'static + use<> {
        let emits = Arc::clone(&self.emits);
        move |payload| emits.lock().unwrap().push(payload)
    }
}

impl ItemHost for FakeHost {
    async fn has_agent(&self, id: &str) -> bool {
        match &self.live_agents {
            Some(live) => live.iter().any(|s| s == id),
            None => self.agent,
        }
    }
    async fn deliver(
        &self,
        id: &str,
        _text: String,
        steer: bool,
    ) -> Result<MessageDelivery, AgentError> {
        self.delivered_to.lock().unwrap().push(id.to_string());
        self.steered.lock().unwrap().push(steer);
        if self.vanish_on_deliver {
            self.gone.store(true, Ordering::SeqCst);
        }
        let live = LiveSession::check(id, |_| true, |_| false).unwrap();
        let file = self.store.read(&live, Clone::clone).await.unwrap();
        *self.seen_at_send.lock().unwrap() = Some(file);
        self.reply
            .lock()
            .unwrap()
            .map_err(|code| AgentError::new(code, "refused"))
    }
}

pub(super) fn host(agent: bool, reply: Result<MessageDelivery, &'static str>) -> FakeHost {
    let dir = tempfile::tempdir().unwrap();
    FakeHost {
        store: Arc::new(ChecklistStore::new(dir.path().to_path_buf())),
        _dir: dir,
        agent,
        reply: Mutex::new(reply),
        seen_at_send: Mutex::new(None),
        emits: Arc::new(Mutex::new(Vec::new())),
        vanish_on_deliver: false,
        gone: AtomicBool::new(false),
        tree: None,
        live_agents: None,
        delivered_to: Mutex::new(Vec::new()),
        steered: Mutex::new(Vec::new()),
    }
}

pub(super) async fn seed(host: &FakeHost, list: Checklist) {
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&live, |file| {
            file.active = Some(list);
            Ok(())
        })
        .await
        .unwrap();
}

pub(super) async fn file(host: &FakeHost) -> ChecklistFile {
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store.read(&live, Clone::clone).await.unwrap()
}

fn status_of(file: &ChecklistFile) -> ItemStatus {
    file.active.as_ref().unwrap().items[0].status
}

async fn send(host: &FakeHost, action: SendAction, text: Option<&str>) -> Value {
    button_press(host, "s1", "p1", "i1", 1, action, text.map(str::to_string))
        .await
        .unwrap()
}

/// The button's call: no trigger, no steer.
async fn button_press(
    host: &impl ItemHost,
    session_id: &str,
    checklist_id: &str,
    item_id: &str,
    base_rev: u64,
    action: SendAction,
    text: Option<String>,
) -> Result<Value, IpcError> {
    item_message_with(
        host,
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
}

async fn complete_as(
    host: &FakeHost,
    trigger: Option<Trigger>,
    steer: bool,
) -> Result<Value, IpcError> {
    item_message_with(
        host,
        "s1",
        "p1",
        "i1",
        1,
        SendAction::Complete,
        None,
        trigger,
        steer,
    )
    .await
}

#[tokio::test]
async fn scheduled_and_run_now_turns_steer_and_the_button_does_not() {
    for (trigger, steer) in [
        (None, false),
        (Some(Trigger::Scheduled), true),
        (Some(Trigger::RunNow), true),
    ] {
        let host = host(true, Ok(MessageDelivery::Sent));
        seed(&host, checklist(vec![item("i1")])).await;
        complete_as(&host, trigger, steer).await.unwrap();
        assert_eq!(*host.steered.lock().unwrap(), [steer], "{trigger:?}");
        assert_eq!(file(&host).await.send_records[0].trigger, trigger);
    }
}

#[tokio::test]
async fn a_refused_deliver_restores_the_item_for_every_trigger() {
    for trigger in [None, Some(Trigger::Scheduled), Some(Trigger::RunNow)] {
        for code in ["prompt-failed", "agent-not-running"] {
            let host = host(true, Err(code));
            seed(&host, checklist(vec![item("i1")])).await;
            let err = complete_as(&host, trigger, trigger.is_some())
                .await
                .unwrap_err();
            assert_eq!(err.code, "prompt-failed", "{trigger:?} {code}");
            let after = file(&host).await;
            assert_eq!(status_of(&after), ItemStatus::Upcoming);
            assert!(after.send_records.is_empty());
            assert!(after.pending_complete.is_empty());
        }
    }
}

#[tokio::test]
async fn a_failed_undo_still_says_restore_failed_for_a_triggered_turn() {
    let mut host = host(true, Err("agent-not-running"));
    host.vanish_on_deliver = true;
    seed(&host, checklist(vec![item("i1")])).await;
    let err = complete_as(&host, Some(Trigger::Scheduled), true)
        .await
        .unwrap_err();
    assert_eq!(err.code, "restore-failed");
}

#[tokio::test]
async fn a_scheduled_turn_goes_to_the_assignee_while_a_tree_member_else_the_panel() {
    for (members, expected) in [(vec!["s1", "m1"], "m1"), (vec!["s1"], "s1")] {
        let mut host = host(true, Ok(MessageDelivery::Sent));
        host.tree = Some(("s1".into(), members.iter().map(|m| m.to_string()).collect()));
        let mut it = item("i1");
        it.assignee = Some("m1".into());
        seed(&host, checklist(vec![it])).await;
        complete_as(&host, Some(Trigger::Scheduled), true)
            .await
            .unwrap();
        assert_eq!(*host.delivered_to.lock().unwrap(), [expected]);
        assert_eq!(file(&host).await.send_records[0].session_id, expected);
    }
}

#[tokio::test]
async fn a_managers_item_send_edits_the_home_list_and_every_member_hears_it() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));
    seed(&host, checklist(vec![developer_item("i1")])).await;

    let out = button_press(
        &host,
        "m1",
        "p1",
        "i1",
        1,
        SendAction::Value,
        Some("7".into()),
    )
    .await
    .unwrap();

    assert_eq!(out["checklist"]["items"][0]["value"], json!("7"));
    let stored = file(&host).await.active.unwrap();
    assert_eq!(stored.items[0].value.as_deref(), Some("7"));
    let emits = host.emits.lock().unwrap();
    let heard: Vec<_> = emits.iter().map(|p| p["sessionId"].clone()).collect();
    assert_eq!(heard, [json!("s1"), json!("m1")]);
}

fn assigned_to_m1() -> Checklist {
    let mut it = developer_item("i1");
    it.assignee = Some("m1".into());
    checklist(vec![it])
}

#[tokio::test]
async fn an_assigned_items_turn_goes_to_the_assignee_and_its_record_names_it() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));
    seed(&host, assigned_to_m1()).await;

    send(&host, SendAction::Ask, Some("why")).await;

    assert_eq!(*host.delivered_to.lock().unwrap(), ["m1"]);
    assert_eq!(file(&host).await.send_records[0].session_id, "m1");
}

#[tokio::test]
async fn a_complete_turn_for_an_assigned_item_waits_on_the_assignees_own_turn() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));
    let mut it = item("i1");
    it.assignee = Some("m1".into());
    seed(&host, checklist(vec![it])).await;

    send(&host, SendAction::Complete, None).await;

    assert_eq!(*host.delivered_to.lock().unwrap(), ["m1"]);
    let stored = file(&host).await;
    assert_eq!(stored.pending_complete[0].session_id, "m1");
    assert_eq!(stored.send_records[0].session_id, "m1");
}

#[tokio::test]
async fn an_unassigned_items_turn_goes_to_the_panels_own_session() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));
    seed(&host, checklist(vec![developer_item("i1")])).await;

    button_press(
        &host,
        "m1",
        "p1",
        "i1",
        1,
        SendAction::Ask,
        Some("why".into()),
    )
    .await
    .unwrap();

    assert_eq!(*host.delivered_to.lock().unwrap(), ["m1"]);
    assert_eq!(file(&host).await.send_records[0].session_id, "m1");
}

#[tokio::test]
async fn an_assignee_that_left_the_tree_is_replaced_by_the_panels_own_session() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into()]));
    seed(&host, assigned_to_m1()).await;

    send(&host, SendAction::Ask, Some("why")).await;

    assert_eq!(*host.delivered_to.lock().unwrap(), ["s1"]);
    assert_eq!(file(&host).await.send_records[0].session_id, "s1");
}

#[tokio::test]
async fn an_assignee_with_no_live_agent_is_refused_and_nothing_is_stored() {
    let mut host = host(true, Ok(MessageDelivery::Sent));
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));
    host.live_agents = Some(vec!["s1".into()]);
    seed(&host, assigned_to_m1()).await;

    let err = button_press(
        &host,
        "s1",
        "p1",
        "i1",
        1,
        SendAction::Ask,
        Some("why".into()),
    )
    .await
    .unwrap_err();

    assert_eq!(err.code, "agent-not-running");
    assert!(host.delivered_to.lock().unwrap().is_empty());
    assert!(file(&host).await.send_records.is_empty());
}

fn one_developer_item() -> Checklist {
    let mut it = item("i1");
    it.requires_value = true;
    it.value = Some("42".into());
    it.value_by = Some(Actor::Developer);
    checklist(vec![it])
}

#[tokio::test]
async fn no_live_agent_ask_and_complete_fail_agent_not_running() {
    let host = host(false, Ok(MessageDelivery::Sent));
    seed(&host, one_developer_item()).await;
    for action in [SendAction::Ask, SendAction::Complete] {
        let err = button_press(&host, "s1", "p1", "i1", 1, action, Some("why".into()))
            .await
            .unwrap_err();
        assert_eq!(err.code, "agent-not-running");
    }
    assert!(host.seen_at_send.lock().unwrap().is_none());
}

#[tokio::test]
async fn value_with_no_agent_is_refused_here_and_stored_via_mutate() {
    let host = host(false, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![developer_item("i1")])).await;
    let err = button_press(
        &host,
        "s1",
        "p1",
        "i1",
        1,
        SendAction::Value,
        Some("7".into()),
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, "agent-not-running");
    assert_eq!(file(&host).await.active.unwrap().items[0].value, None);

    let op = json!({ "op": "setValue", "id": "i1", "value": "7" });
    let stored = crate::ipc::checklist::mutate_with(&host, "s1", "p1", 1, None, &op)
        .await
        .unwrap();
    assert_eq!(stored["items"][0]["value"], json!("7"));
}

#[tokio::test]
async fn state_and_record_stored_before_send() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![developer_item("i1")])).await;
    let out = send(&host, SendAction::Value, Some("7")).await;
    let seen = host.seen_at_send.lock().unwrap().clone().unwrap();
    let list = seen.active.as_ref().unwrap();
    assert_eq!(list.items[0].value.as_deref(), Some("7"));
    assert_eq!(seen.send_records.len(), 1);
    assert_eq!(out["checklist"]["items"][0]["value"], json!("7"));
}

#[tokio::test]
async fn refused_send_undoes_complete_and_removes_record() {
    let host = host(true, Err("agent-not-running"));
    seed(&host, one_developer_item()).await;
    let err = button_press(&host, "s1", "p1", "i1", 1, SendAction::Complete, None)
        .await
        .unwrap_err();
    assert_eq!(err.code, "prompt-failed");
    let after = file(&host).await;
    assert_eq!(status_of(&after), ItemStatus::Upcoming);
    assert!(after.send_records.is_empty());
    assert!(after.pending_complete.is_empty());
    let sent = host.seen_at_send.lock().unwrap().clone().unwrap();
    assert_eq!(status_of(&sent), ItemStatus::InProgress);
    assert_eq!(host.emits.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn refused_send_after_value_keeps_the_value() {
    let host = host(true, Err("agent-not-running"));
    seed(&host, checklist(vec![developer_item("i1")])).await;
    button_press(
        &host,
        "s1",
        "p1",
        "i1",
        1,
        SendAction::Value,
        Some("7".into()),
    )
    .await
    .unwrap_err();
    let after = file(&host).await;
    assert_eq!(
        after.active.as_ref().unwrap().items[0].value.as_deref(),
        Some("7")
    );
    assert!(after.send_records.is_empty());
}

#[tokio::test]
async fn returns_sent_queued_held() {
    for (delivery, name) in [
        (MessageDelivery::Sent, "sent"),
        (MessageDelivery::Queued, "queued"),
        (MessageDelivery::Held, "held"),
    ] {
        let host = host(true, Ok(delivery));
        seed(&host, checklist(vec![item("i1")])).await;
        let out = send(&host, SendAction::Ask, Some("why")).await;
        assert_eq!(out["delivery"], json!(name));
        assert!(has_send_record_for_ask(&file(&host).await, &host).await);
    }
}

#[tokio::test]
async fn only_a_delivery_failure_reports_prompt_failed() {
    let host = host(true, Err("agent-not-running"));
    seed(&host, one_developer_item()).await;
    let err = button_press(&host, "s1", "p1", "i1", 1, SendAction::Complete, None)
        .await
        .unwrap_err();
    assert_eq!(err.code, "prompt-failed");

    let no_agent = self::host(false, Ok(MessageDelivery::Sent));
    seed(&no_agent, one_developer_item()).await;
    let err = button_press(&no_agent, "s1", "p1", "i1", 1, SendAction::Complete, None)
        .await
        .unwrap_err();
    assert_ne!(err.code, "prompt-failed");
}

#[tokio::test]
async fn a_failed_undo_reports_restore_failed_not_prompt_failed() {
    let mut host = host(true, Err("agent-not-running"));
    host.vanish_on_deliver = true;
    seed(&host, one_developer_item()).await;
    let err = button_press(&host, "s1", "p1", "i1", 1, SendAction::Complete, None)
        .await
        .unwrap_err();
    assert_eq!(err.code, "restore-failed");
    assert!(err.message.contains("could not be restored"));
}

async fn has_send_record_for_ask(file: &ChecklistFile, _host: &FakeHost) -> bool {
    let record = &file.send_records[0];
    has_send_record(
        file,
        &record.checklist_id,
        &record.item_id,
        record.rev,
        SendAction::Ask,
        &crate::agent_tools::checklist_envelope::wrap(
            "p1",
            "i1",
            record.rev,
            SendAction::Ask,
            "why",
        ),
    )
}

#[tokio::test]
async fn engine_refusal_returns_error_and_checklist() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![item("i1")])).await;
    let out = send(&host, SendAction::Ask, Some("   ")).await;
    assert_eq!(out["error"]["code"], json!("invalid_input"));
    assert_eq!(out["checklist"]["id"], json!("p1"));
    assert!(host.seen_at_send.lock().unwrap().is_none());
    assert!(file(&host).await.send_records.is_empty());
}

#[tokio::test]
async fn emits_checklist_update_with_developer_actor() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![developer_item("i1")])).await;
    send(&host, SendAction::Value, Some("7")).await;
    let emits = host.emits.lock().unwrap();
    assert_eq!(emits.len(), 1);
    assert_eq!(emits[0]["by"], json!("developer"));
}

#[tokio::test]
async fn the_panel_snapshot_carries_each_steps_time_box_bell_and_stamps() {
    use crate::checklist::model::{Alarm, TimeBox};
    let host = host(true, Ok(MessageDelivery::Sent));
    let mut timed = item("i1");
    timed.time_box = Some(TimeBox::Duration { minutes: 20 });
    timed.alarm = Some(Alarm {
        on: true,
        warn_minutes: Some(5),
    });
    timed.started_at = Some("2026-12-04T10:00:00.000Z".into());
    seed(&host, checklist(vec![timed])).await;
    let out = crate::ipc::checklist::get_with(&host, "s1").await.unwrap();
    let step = &out["checklist"]["items"][0];
    assert_eq!(step["timeBox"], json!({"kind": "duration", "minutes": 20}));
    assert_eq!(step["alarm"], json!({"on": true, "warnMinutes": 5}));
    assert_eq!(step["startedAt"], json!("2026-12-04T10:00:00.000Z"));
}

#[tokio::test]
async fn ask_emits_nothing_because_nothing_changed() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![item("i1")])).await;
    send(&host, SendAction::Ask, Some("why")).await;
    assert!(host.emits.lock().unwrap().is_empty());
}

#[tokio::test]
async fn clear_resolved_runs_after_each_op_kind() {
    use crate::checklist::model::PendingComplete;
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![item("i1")])).await;
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    // The item is still upcoming, so this entry is already resolved.
    host.store
        .apply(&live, |file| {
            file.pending_complete.push(PendingComplete {
                checklist_id: "p1".into(),
                item_id: "i1".into(),
                turn_marker: 1,
                started: false,
                session_id: "s1".into(),
            });
            Ok(())
        })
        .await
        .unwrap();

    send(&host, SendAction::Ask, Some("why")).await;

    assert!(file(&host).await.pending_complete.is_empty());
}

#[test]
fn action_names_map_to_their_actions_and_unknown_is_none() {
    assert_eq!(action_of("ask"), Some(SendAction::Ask));
    assert_eq!(action_of("value"), Some(SendAction::Value));
    assert_eq!(action_of("complete"), Some(SendAction::Complete));
    assert_eq!(action_of("Complete"), None);
    assert_eq!(action_of(""), None);
}
