use serde_json::{json, Value};

use super::*;
use crate::checklist::assign::assign_item;
use crate::checklist::model::AutoRunWhen;
use crate::checklist::test_support::{checklist, completed, item};

fn invalid(field: &'static str) -> ChecklistError {
    ChecklistError::field(ErrorCode::InvalidInput, field)
}

#[test]
fn tick_stores_previous_status() {
    let mut it = item("i1");
    it.status = ItemStatus::InProgress;
    set_status(&mut it, ItemStatus::Complete, 5, Actor::Developer);
    assert_eq!(it.status, ItemStatus::Complete);
    assert_eq!(it.previous_status, Some(ItemStatus::InProgress));
    assert_eq!(it.completed_by, Some(Actor::Developer));
    assert_eq!(it.updated_by, Actor::Developer);
}

#[test]
fn untick_restores_or_upcoming() {
    let mut it = completed("i1", Actor::Developer);
    it.previous_status = Some(ItemStatus::Next);
    set_status(&mut it, ItemStatus::Upcoming, 6, Actor::Developer);
    assert_eq!(it.status, ItemStatus::Next);
    assert_eq!(it.previous_status, None);
    assert_eq!(it.completed_by, None);

    let mut bare = completed("i2", Actor::Developer);
    bare.previous_status = None;
    set_status(&mut bare, ItemStatus::Blocked, 6, Actor::Developer);
    assert_eq!(bare.status, ItemStatus::Upcoming);
}

#[test]
fn non_complete_move_keeps_previous_status() {
    let mut it = item("i1");
    it.status = ItemStatus::Next;
    it.previous_status = Some(ItemStatus::Blocked);
    set_status(&mut it, ItemStatus::InProgress, 3, Actor::Agent);
    assert_eq!(it.status, ItemStatus::InProgress);
    assert_eq!(it.previous_status, Some(ItemStatus::Blocked));
}

#[test]
fn status_rev_is_checklist_rev() {
    let mut list = checklist(vec![item("i1")]);
    let rev = bump_rev(&mut list);
    assert_eq!(rev, 2);
    set_status(&mut list.items[0], ItemStatus::Next, rev, Actor::Agent);
    assert_eq!(list.items[0].status_rev, list.rev);

    // A text change stamps `rev` but is not a status change.
    let rev = bump_rev(&mut list);
    let fields = EditFields {
        text: Some("new"),
        ..EditFields::default()
    };
    edit_item(&mut list, "i1", fields, rev, Actor::Agent).unwrap();
    assert_eq!(list.items[0].rev, 3);
    assert_eq!(list.items[0].status_rev, 2);
}

// Rust identifiers cannot start with a digit, so tasks.md's `21st_op_too_large` is spelled out.
#[test]
fn twenty_first_op_too_large() {
    let ops = |n: usize| -> Vec<Value> {
        (0..n)
            .map(|_| json!({"op": "remove", "id": "i1"}))
            .collect()
    };
    assert_eq!(decode_ops(&ops(20)).unwrap().len(), 20);
    assert_eq!(
        decode_ops(&ops(21)),
        Err(ChecklistError::field(ErrorCode::TooLarge, "ops"))
    );
}

#[test]
fn forty_first_item_too_large() {
    let mut list = checklist((1..=40).map(|n| item(&format!("i{n}"))).collect());
    let new = NewItem {
        text: "one more".into(),
        owner: None,
        requires_value: None,
        agent_completable: None,
        group: None,
        depends_on: None,
        time_box: None,
        alarm: None,
        assignee: None,
        auto_run: None,
    };
    assert_eq!(
        add_item(&mut list, None, &new, 2, Actor::Agent),
        Err(ChecklistError::field(ErrorCode::TooLarge, "items"))
    );
    assert_eq!(list.items.len(), 40);
    list.items.pop();
    assert!(add_item(&mut list, None, &new, 2, Actor::Agent).is_ok());
}

#[test]
fn unknown_op_invalid_input() {
    assert_eq!(
        decode_op(&json!({"op": "explode", "id": "i1"})),
        Err(invalid("op"))
    );
    assert_eq!(decode_op(&json!({"id": "i1"})), Err(invalid("op")));
    assert_eq!(
        decode_op(&json!({"op": "remove", "id": "i1", "stray": 1})),
        Err(invalid("op"))
    );
}

#[test]
fn add_op_decodes_optional_owner() {
    let with = decode_op(&json!({"op": "add", "item": {"text": "t", "owner": "human"}})).unwrap();
    let ChecklistOp::Add { item, .. } = with else {
        panic!("not an add");
    };
    assert_eq!(item.owner, Some(ItemOwner::Human));

    let without = decode_op(&json!({"op": "add", "after": "i1", "item": {"text": "t"}})).unwrap();
    let ChecklistOp::Add { after, item } = without else {
        panic!("not an add");
    };
    assert_eq!((item.owner, after.as_deref()), (None, Some("i1")));
}

#[test]
fn add_op_unknown_owner_invalid_input() {
    assert_eq!(
        decode_op(&json!({"op": "add", "item": {"text": "t", "owner": "nobody"}})),
        Err(invalid("op"))
    );
}

#[test]
fn error_code_all_has_twenty_three() {
    assert_eq!(ErrorCode::ALL.len(), 23);
    let names: std::collections::HashSet<_> = ErrorCode::ALL.iter().map(|c| c.as_str()).collect();
    assert_eq!(names.len(), 23);
    assert_eq!(
        ErrorCode::NotAgentCompletable.as_str(),
        "not_agent_completable"
    );
    assert_eq!(ErrorCode::InvalidTimeBox.as_str(), "invalid_time_box");
    assert_eq!(ErrorCode::InvalidAlarm.as_str(), "invalid_alarm");
    assert_eq!(ErrorCode::NotAssignee.as_str(), "not_assignee");
    assert_eq!(ErrorCode::ReadOnlyRole.as_str(), "read_only_role");
    assert_eq!(ErrorCode::InvalidAssignee.as_str(), "invalid_assignee");
    assert_eq!(ErrorCode::NoTimeBox.as_str(), "no_time_box");
    assert_eq!(ErrorCode::MomentPassed.as_str(), "moment_passed");
}

#[test]
fn set_auto_run_op_decodes_an_object_or_null_and_needs_the_key() {
    let set = decode_op(
        &json!({"op": "setAutoRun", "id": "i1", "autoRun": {"when": "at", "at": "2030-01-01T00:00:00.000Z"}}),
    )
    .unwrap();
    assert_eq!(
        set,
        ChecklistOp::SetAutoRun {
            id: "i1".into(),
            auto_run: Some(AutoRun {
                when: AutoRunWhen::At,
                at: Some("2030-01-01T00:00:00.000Z".into())
            })
        }
    );
    let off = decode_op(&json!({"op": "setAutoRun", "id": "i1", "autoRun": null})).unwrap();
    assert_eq!(
        off,
        ChecklistOp::SetAutoRun {
            id: "i1".into(),
            auto_run: None
        }
    );
    assert_eq!(
        decode_op(&json!({"op": "setAutoRun", "id": "i1"})),
        Err(invalid("op"))
    );
    assert_eq!(
        decode_op(&json!({"op": "setAutoRun", "id": "i1", "autoRun": {"when": "soon"}})),
        Err(invalid("op"))
    );
}

#[test]
fn assign_op_decodes_a_session_id_or_null_and_needs_the_key() {
    let set = decode_op(&json!({"op": "assign", "id": "i1", "assignee": "m1"})).unwrap();
    assert_eq!(
        set,
        ChecklistOp::Assign {
            id: "i1".into(),
            assignee: Some("m1".into())
        }
    );
    let clear = decode_op(&json!({"op": "assign", "id": "i1", "assignee": null})).unwrap();
    assert_eq!(
        clear,
        ChecklistOp::Assign {
            id: "i1".into(),
            assignee: None
        }
    );
    assert_eq!(
        decode_op(&json!({"op": "assign", "id": "i1"})),
        Err(invalid("op"))
    );
    assert_eq!(set.target_id(), Some("i1"));
}

#[test]
fn add_op_decodes_assignee_and_stamps_it_on_the_item() {
    let op = decode_op(&json!({"op": "add", "item": {"text": "t", "assignee": "m1"}})).unwrap();
    let ChecklistOp::Add { item, .. } = op else {
        panic!("not an add");
    };
    let mut list = checklist(vec![]);
    let id = add_item(&mut list, None, &item, 2, Actor::Agent).unwrap();
    assert_eq!(list.items[0].id, id);
    assert_eq!(list.items[0].assignee.as_deref(), Some("m1"));
}

#[test]
fn assign_item_sets_clears_and_stamps_and_refuses_an_empty_id() {
    let mut one = item("i1");
    assign_item(&mut one, Some("m1"), 4, Actor::Agent).unwrap();
    assert_eq!((one.assignee.as_deref(), one.rev), (Some("m1"), 4));
    assign_item(&mut one, None, 5, Actor::Agent).unwrap();
    assert_eq!((one.assignee.as_deref(), one.rev), (None, 5));
    assert_eq!(
        assign_item(&mut one, Some(""), 6, Actor::Agent),
        Err(ChecklistError::field(
            ErrorCode::InvalidAssignee,
            "assignee"
        ))
    );
    assert_eq!(one.rev, 5);
}

fn new_with(text: &str, depends_on: Option<Vec<String>>) -> NewItem {
    NewItem {
        text: text.into(),
        owner: None,
        requires_value: None,
        agent_completable: None,
        group: None,
        depends_on,
        time_box: None,
        alarm: None,
        assignee: None,
        auto_run: None,
    }
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[test]
fn add_accepts_depends_on_and_edit_replaces_or_clears_it() {
    let mut list = checklist(vec![item("i1"), item("i2")]);
    let id = add_item(
        &mut list,
        None,
        &new_with("c", Some(ids(&["i1", "i2"]))),
        2,
        Actor::Agent,
    )
    .unwrap();
    assert_eq!(list.items[2].depends_on, ids(&["i1", "i2"]));

    let replace = EditFields {
        depends_on: Some(&ids(&["i2"])),
        ..EditFields::default()
    };
    let changed = edit_item(&mut list, &id, replace, 3, Actor::Agent).unwrap();
    assert_eq!(changed, ["dependsOn"]);
    assert_eq!(list.items[2].depends_on, ids(&["i2"]));

    let clear = EditFields {
        depends_on: Some(&[]),
        ..EditFields::default()
    };
    edit_item(&mut list, &id, clear, 4, Actor::Agent).unwrap();
    assert!(list.items[2].depends_on.is_empty());
    assert_eq!(list.items[2].rev, 4);
}

#[test]
fn add_and_edit_refuse_unknown_cycle_and_oversized_dependencies() {
    let mut list = checklist(vec![item("i1"), item("i2")]);
    let refused = |list: &mut Checklist, depends_on: Vec<String>| {
        add_item(
            list,
            None,
            &new_with("x", Some(depends_on)),
            2,
            Actor::Agent,
        )
        .unwrap_err()
    };
    assert_eq!(
        refused(&mut list, ids(&["i9"])),
        ChecklistError::item(ErrorCode::UnknownItem, "i9")
    );
    let many: Vec<String> = (0..11).map(|n| format!("d{n}")).collect();
    assert_eq!(
        refused(&mut list, many).code,
        ErrorCode::TooManyDependencies
    );
    let huge: Vec<String> = (0..1000).map(|n| format!("d{n}")).collect();
    assert_eq!(
        refused(&mut list, huge).code,
        ErrorCode::TooManyDependencies
    );
    assert_eq!(list.items.len(), 2);

    list.items[1].depends_on = ids(&["i1"]);
    let cycle = EditFields {
        depends_on: Some(&ids(&["i2"])),
        ..EditFields::default()
    };
    assert_eq!(
        edit_item(&mut list, "i1", cycle, 3, Actor::Agent),
        Err(ChecklistError::item(ErrorCode::DependencyCycle, "i2"))
    );
    assert!(list.items[0].depends_on.is_empty());
}

#[test]
fn remove_clears_the_id_from_dependents_and_the_id_is_not_reused() {
    let mut dependent = item("i2");
    dependent.depends_on = ids(&["i1"]);
    let mut list = checklist(vec![item("i1"), dependent]);

    let changed = remove_item(&mut list, "i1", 5, Actor::Developer).unwrap();

    assert_eq!(changed, ["i2"]);
    assert!(list.items[0].depends_on.is_empty());
    assert_eq!(list.items[0].rev, 5);
    let id = add_item(&mut list, None, &new_with("n", None), 6, Actor::Agent).unwrap();
    assert_eq!(id, "i3");
}

#[test]
fn set_status_stamps_started_at_and_completed_at_and_reopen_clears_them() {
    let mut it = item("i1");

    set_status(&mut it, ItemStatus::InProgress, 2, Actor::Developer);
    let started = it.started_at.clone();
    assert!(started.is_some());
    assert_eq!(it.completed_at, None);

    set_status(&mut it, ItemStatus::Complete, 3, Actor::Developer);
    assert_eq!(
        it.started_at, started,
        "the stretch is kept to read the time taken"
    );
    assert!(it.completed_at.is_some());

    // Reopen returns to in_progress: a new stretch begins, the finish is cleared.
    set_status(&mut it, ItemStatus::Upcoming, 4, Actor::Developer);
    assert_eq!(it.status, ItemStatus::InProgress);
    assert_eq!(it.completed_at, None);
    assert!(it.started_at.is_some());
}

#[test]
fn leaving_in_progress_for_another_status_clears_started_at() {
    let mut it = item("i1");
    set_status(&mut it, ItemStatus::InProgress, 2, Actor::Agent);

    set_status(&mut it, ItemStatus::Blocked, 3, Actor::Agent);

    assert_eq!(it.started_at, None);
    assert_eq!(it.completed_at, None);
}

#[test]
fn ticking_a_step_that_was_never_in_progress_has_no_started_at() {
    let mut it = item("i1");

    set_status(&mut it, ItemStatus::Complete, 2, Actor::Developer);

    assert_eq!(it.started_at, None);
    assert!(it.completed_at.is_some());
}

#[test]
fn a_status_that_does_not_change_keeps_the_stamps() {
    let mut it = item("i1");
    set_status(&mut it, ItemStatus::InProgress, 2, Actor::Agent);
    let started = it.started_at.clone();

    set_status(&mut it, ItemStatus::InProgress, 3, Actor::Agent);

    assert_eq!(it.started_at, started);
}
