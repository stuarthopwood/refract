use serde_json::json;

use super::*;
use crate::agent_tools::MAX_RESULT_BYTES;
use crate::checklist::changes::{peer_changes, user_changes};
use crate::checklist::developer_ops::apply_developer;
use crate::checklist::model::{
    Actor, Alarm, ItemOwner, ItemStatus, LastDeveloperOp, OpKind, TimeBox,
};
use crate::checklist::test_support::{checklist, item, op, READER};
use crate::checklist::time_box::iso;

/// Every byte of a worst-case item: maximum keys and flags, a four-digit rev, and 60 bytes of
/// quotes, which JSON escapes to 120.
fn worst_item(n: usize) -> ChecklistItem {
    let mut it = item(&format!("i{n}"));
    it.text = "\"".repeat(200);
    it.status = ItemStatus::InProgress;
    it.owner = ItemOwner::Either;
    it.requires_value = true;
    it.value = Some("v".repeat(1024));
    it.value_by = Some(Actor::Developer);
    it.rev = 9999;
    it.updated_by = Actor::Developer;
    it.edited_by_developer = true;
    it
}

fn worst_list(count: usize) -> Checklist {
    let mut list = checklist((1..=count).map(worst_item).collect());
    list.title = "\"".repeat(120);
    list.rev = 9999;
    list
}

fn worst_changes(list: &mut Checklist) -> ChangeSet {
    for it in &mut list.items {
        it.last_developer_ops = vec![LastDeveloperOp {
            kind: OpKind::Edit,
            rev: 9000,
            fields: vec!["text".into(), "group".into()],
        }];
    }
    user_changes(list, READER)
}

fn size(value: &Value) -> usize {
    value.to_string().len()
}

fn result_for(list: &Checklist, changes: &ChangeSet) -> Value {
    let ids: Vec<String> = list.items.iter().map(|i| i.id.clone()).collect();
    build_result(&ResultInput {
        list,
        duplicate: false,
        assigned: Some(("ids", &ids)),
        items: list.items.iter().collect(),
        full: false,
        now_ms: 0,
        changes,
        tree: None,
        timers: None,
    })
}

#[test]
fn item_text_cut_to_60_bytes_with_truncated_flag() {
    let mut long = item("i1");
    long.text = format!("{}é", "a".repeat(59));
    let out = compact_item(&long, 0);
    assert_eq!(out["text"], "a".repeat(59));
    assert_eq!(out["textTruncated"], true);

    let mut exact = item("i2");
    exact.text = "b".repeat(60);
    let out = compact_item(&exact, 0);
    assert_eq!(out["text"].as_str().unwrap().len(), 60);
    assert!(out.get("textTruncated").is_none());
}

#[test]
fn values_never_inlined() {
    let mut it = item("i1");
    it.value = Some("hunter2".into());
    let compact = compact_item(&it, 0);
    assert_eq!(
        (compact["hasValue"].clone(), compact["valueBytes"].clone()),
        (json!(true), json!(7))
    );
    assert!(!compact.to_string().contains("hunter2"));

    let list = checklist(vec![it]);
    let set = user_changes(&list, READER);
    assert!(!result_for(&list, &set).to_string().contains("hunter2"));
    assert_eq!(compact_item(&item("i2"), 0)["hasValue"], false);
}

#[test]
fn items_budget_3948() {
    let list = worst_list(40);
    let items: Vec<&ChecklistItem> = list.items.iter().collect();
    let (page, more) = items_page(&items, false, 0);
    assert!(more);
    let used: usize = page.iter().map(size).sum::<usize>() + page.len() - 1;
    assert!(used <= ITEMS_BUDGET_BYTES, "{used}");
    // One more item would not have fit.
    assert!(used + 1 + size(&compact_item(&list.items[page.len()], 0)) > ITEMS_BUDGET_BYTES);

    // A full item always fits, so a full page is never empty.
    let (full, _) = items_page(&items, true, 0);
    assert!(!full.is_empty());
    assert!(full[0].get("lastDeveloperOps").is_none());
    assert_eq!(full[0]["value"].as_str().unwrap().len(), 1024);
}

#[test]
fn create_40_items_lists_all_ids_and_first_11_items() {
    let list = worst_list(40);
    let out = result_for(&list, &user_changes(&list, READER));
    assert_eq!(out["ids"].as_array().unwrap().len(), 40);
    assert_eq!(out["items"].as_array().unwrap().len(), 11);
    assert_eq!(out["moreItems"], true);
    assert_eq!(out["itemCount"], 40);
}

#[test]
fn worst_case_result_at_most_7168() {
    let mut list = worst_list(40);
    let changes = worst_changes(&mut list);
    assert_eq!(changes.changes.len(), 20);
    assert!(changes.more);
    let out = result_for(&list, &changes);
    assert!(size(&out) <= RESULT_BUDGET_BYTES, "{}", size(&out));
    assert_eq!(out["userChanges"].as_array().unwrap().len(), 20);
}

fn tree_result_for(list: &Checklist, changes: &ChangeSet, role: Role) -> Value {
    let ids: Vec<String> = list.items.iter().map(|i| i.id.clone()).collect();
    build_result(&ResultInput {
        list,
        duplicate: false,
        assigned: Some(("ids", &ids)),
        items: list.items.iter().collect(),
        full: false,
        now_ms: 0,
        changes,
        tree: Some(TreeView {
            role,
            peers: peer_changes(list, READER),
        }),
        timers: None,
    })
}

/// A step a Manager's agent changed, assigned to that Manager.
fn peer_item(n: usize) -> ChecklistItem {
    let mut it = worst_item(n);
    it.edited_by_developer = false;
    it.updated_by = Actor::Agent;
    it.updated_by_session = Some("0123456789abcdef0123456789abcdef0123".into());
    it.assignee = Some("0123456789abcdef0123456789abcdef0123".into());
    it
}

#[test]
fn a_tree_result_carries_role_assignee_and_peer_changes() {
    let mut mine = item("i1");
    mine.assignee = None;
    let mut theirs = item("i2");
    theirs.rev = 5;
    theirs.status = ItemStatus::Complete;
    theirs.updated_by = Actor::Agent;
    theirs.updated_by_session = Some("m1".into());
    theirs.assignee = Some("m1".into());
    let list = checklist(vec![mine, theirs]);

    let out = tree_result_for(&list, &user_changes(&list, READER), Role::Director);

    assert_eq!(out["role"], "director");
    assert_eq!(out["items"][1]["assignee"], "m1");
    assert!(out["items"][0].get("assignee").is_none());
    assert_eq!(out["morePeerChanges"], false);
    assert_eq!(
        out["peerChanges"],
        json!([{ "rev": 5, "itemId": "i2", "by": "m1", "status": "complete" }])
    );
}

#[test]
fn a_result_outside_a_tree_has_no_tree_fields() {
    let mut it = item("i1");
    it.assignee = Some("m1".into());
    it.updated_by = Actor::Agent;
    it.updated_by_session = Some("m1".into());
    let list = checklist(vec![it]);

    let out = result_for(&list, &user_changes(&list, READER));

    for key in ["role", "peerChanges", "morePeerChanges"] {
        assert!(out.get(key).is_none(), "{key}");
    }
    assert!(out["items"][0].get("assignee").is_none());
}

#[test]
fn worst_case_tree_result_stays_within_the_budget() {
    let mut list = checklist((1..=40).map(peer_item).collect());
    list.title = "\"".repeat(120);
    list.rev = 9999;
    let changes = worst_changes(&mut list);
    let out = tree_result_for(&list, &changes, Role::Director);
    assert_eq!(out["peerChanges"].as_array().unwrap().len(), 10);
    assert_eq!(out["morePeerChanges"], true);
    assert!(size(&out) <= RESULT_BUDGET_BYTES, "{}", size(&out));
    assert!(out["items"].as_array().unwrap().len() < 11);
}

#[test]
fn worst_case_error_header_plus_items_under_4069() {
    let list = worst_list(40);
    for code in ErrorCode::ALL {
        let mut err = ChecklistError::field(code, "agentCompletable");
        err.item_ids = list.items.iter().map(|i| i.id.clone()).collect();
        let out = error_payload(&err, Some(&list), 0);
        assert!(size(&out) <= 4069, "{code:?} {}", size(&out));
        assert!(message(code).len() <= MAX_MESSAGE_BYTES, "{code:?}");
    }
}

#[test]
fn worst_case_under_max_result_bytes() {
    let mut list = worst_list(40);
    let changes = worst_changes(&mut list);
    assert!(size(&result_for(&list, &changes)) < MAX_RESULT_BYTES);
    let err = ChecklistError::new(ErrorCode::Conflict);
    assert!(size(&error_payload(&err, Some(&list), 0)) < MAX_RESULT_BYTES);
}

#[test]
fn conflict_lists_items_within_budget() {
    let list = worst_list(40);
    let ids: Vec<String> = list.items.iter().map(|i| i.id.clone()).collect();
    let out = error_payload(
        &ChecklistError::items(ErrorCode::Conflict, ids),
        Some(&list),
        0,
    );
    assert_eq!(out["error"]["code"], "conflict");
    assert_eq!(out["items"].as_array().unwrap().len(), 11);
    assert_eq!(out["moreItems"], true);

    // Only the conflicting items are listed when they are few.
    let few = error_payload(
        &ChecklistError::item(ErrorCode::Conflict, "i7"),
        Some(&list),
        0,
    );
    assert_eq!(few["items"].as_array().unwrap().len(), 1);
    assert_eq!(few["items"][0]["id"], "i7");
    assert_eq!(few["moreItems"], false);
}

#[test]
fn item_removed_vs_unknown_item() {
    let mut list = checklist(vec![item("i1"), item("i2")]);
    let applied =
        apply_developer(&list, list.rev, &op(json!({"op": "remove", "id": "i2"}))).unwrap();
    list = applied.checklist;
    let removed = crate::checklist::ops::find(&list, "i2").unwrap_err();
    let unknown = crate::checklist::ops::find(&list, "i99").unwrap_err();

    let a = error_payload(&removed, Some(&list), 0);
    let b = error_payload(&unknown, Some(&list), 0);
    assert_eq!(a["error"]["code"], "item_removed");
    assert_eq!(b["error"]["code"], "unknown_item");
    assert_ne!(a["error"]["message"], b["error"]["message"]);
    // Neither names an item that exists, so both list the checklist for re-planning.
    assert_eq!(a["items"].as_array().unwrap().len(), 1);
    assert_eq!(b["items"][0]["id"], "i1");
    assert_eq!(error_payload(&removed, None, 0).get("items"), None);
}

#[test]
fn not_agent_completable_has_a_message() {
    let text = message(ErrorCode::NotAgentCompletable);
    assert!(text.contains("complete"));
    assert!(text.len() <= MAX_MESSAGE_BYTES);
    let out = error_payload(
        &ChecklistError::item(ErrorCode::NotAgentCompletable, "i1"),
        None,
        0,
    );
    assert_eq!(out["error"]["code"], "not_agent_completable");
    assert_eq!(out["error"]["message"], text);
}

const MIN: i64 = 60_000;

fn timed(minutes: u32) -> ChecklistItem {
    let mut it = item("t1");
    it.status = ItemStatus::InProgress;
    it.time_box = Some(TimeBox::Duration { minutes });
    it.started_at = Some(iso(0));
    it
}

#[test]
fn a_timed_step_reports_its_due_instant_and_state_at_the_callers_clock() {
    let it = timed(10);
    let running = compact_item(&it, MIN);
    assert_eq!(running["timeState"], "running");
    assert_eq!(running["dueAt"], json!(iso(10 * MIN)));
    assert_eq!(running["timeBox"]["minutes"], 10);
    assert_eq!(compact_item(&it, 8 * MIN)["timeState"], "warning");
    assert_eq!(compact_item(&it, 11 * MIN)["timeState"], "overdue");
}

#[test]
fn a_step_without_a_box_carries_no_time_fields() {
    let out = compact_item(&item("i1"), 5 * MIN);
    for key in ["timeBox", "alarm", "dueAt", "timeState", "timeTakenSeconds"] {
        assert!(out.get(key).is_none(), "{key}");
    }
}

#[test]
fn a_completed_step_reports_the_time_it_took() {
    let mut it = timed(15);
    it.status = ItemStatus::Complete;
    it.completed_at = Some(iso(14 * MIN));
    for out in [compact_item(&it, 20 * MIN), full_item(&it, 20 * MIN)] {
        assert_eq!(out["timeTakenSeconds"], 840);
        assert_eq!(out["timeState"], "done");
    }
}

#[test]
fn a_full_item_keeps_its_stored_time_fields_once() {
    let mut it = timed(10);
    it.alarm = Some(Alarm {
        on: false,
        warn_minutes: Some(5),
    });
    let out = full_item(&it, MIN);
    assert_eq!(out["alarm"]["on"], false);
    assert_eq!(out["startedAt"], json!(iso(0)));
    assert_eq!(out["timeState"], "running");
}

#[test]
fn a_step_with_a_scheduled_run_reports_where_it_stands() {
    use crate::checklist::model::{AutoRun, AutoRunWhen, ChecklistFile};
    use crate::checklist::timers::stamp_run_fired;

    const T: i64 = 1_800_000_000_000;
    let armed = ChecklistItem {
        time_box: Some(TimeBox::Due { at: iso(T) }),
        auto_run: Some(AutoRun {
            when: AutoRunWhen::Due,
            at: None,
        }),
        ..item("i1")
    };
    let list = checklist(vec![armed, item("i2")]);
    let mut file = ChecklistFile::empty();
    file.active = Some(list.clone());
    let changes = user_changes(&list, READER);
    let render = |now_ms: i64, timers: Option<&[TimerEntry]>| {
        build_result(&ResultInput {
            list: &list,
            duplicate: false,
            assigned: None,
            items: list.items.iter().collect(),
            full: true,
            now_ms,
            changes: &changes,
            tree: None,
            timers,
        })
    };

    let before = render(T - 1, Some(&file.timers));
    assert_eq!(before["items"][0]["autoRun"], json!({"when": "due"}));
    assert_eq!(before["items"][0]["autoRunState"], "armed");
    assert!(before["items"][1].get("autoRun").is_none());
    assert!(before["items"][1].get("autoRunState").is_none());

    stamp_run_fired(&mut file, "p1", "i1", T);
    let after = render(T + 1, Some(&file.timers));
    assert_eq!(after["items"][0]["autoRunState"], "ran");

    let without = render(T - 1, None);
    assert!(without["items"][0].get("autoRunState").is_none());
}
