use super::*;
use crate::checklist::model::ItemStatus;
use crate::checklist::test_support::{checklist, completed, get, item, op};
use serde_json::json;

const DIRECTOR: Caller = Caller {
    session_id: "d1",
    role: Role::Director,
};
const M1: Caller = Caller {
    session_id: "m1",
    role: Role::Manager,
};
const STAFF: Caller = Caller {
    session_id: "x1",
    role: Role::ReadOnly,
};

fn assigned(id: &str, to: &str) -> crate::checklist::model::ChecklistItem {
    let mut it = item(id);
    it.assignee = Some(to.to_string());
    it
}

/// i1 is m1's, i2 and i4 are m2's, i3 is the Director's; i4 waits on i1.
fn tree() -> Checklist {
    let mut i4 = assigned("i4", "m2");
    i4.depends_on = vec!["i1".into()];
    let mut list = checklist(vec![
        assigned("i1", "m1"),
        assigned("i2", "m2"),
        item("i3"),
        i4,
    ]);
    let rev = list.rev;
    for reader in ["d1", "m1", "x1"] {
        list.cursor_mut(reader).issued_seen_rev = rev;
    }
    list
}

fn children() -> Vec<String> {
    vec!["m1".into(), "m2".into()]
}

fn run(list: &Checklist, caller: &Caller, ops: &[ChecklistOp]) -> Result<Applied, ChecklistError> {
    apply_scoped(list, caller, &children(), list.rev, ops)
}

fn not_assignee(ids: &[&str]) -> ChecklistError {
    ChecklistError::items(
        ErrorCode::NotAssignee,
        ids.iter().map(|s| s.to_string()).collect(),
    )
}

fn each_op_on(id: &str) -> Vec<(&'static str, ChecklistOp)> {
    vec![
        ("edit", op(json!({"op": "edit", "id": id, "text": "new"}))),
        ("move", op(json!({"op": "move", "id": id}))),
        ("remove", op(json!({"op": "remove", "id": id}))),
        (
            "setStatus",
            op(json!({"op": "setStatus", "id": id, "status": "in_progress"})),
        ),
        (
            "setValue",
            op(json!({"op": "setValue", "id": id, "value": "v"})),
        ),
        (
            "assign",
            op(json!({"op": "assign", "id": id, "assignee": "m1"})),
        ),
    ]
}

#[test]
fn a_manager_may_edit_move_set_status_and_set_value_on_its_own_step_and_is_stamped() {
    let list = tree();
    for (name, one) in each_op_on("i1")
        .into_iter()
        .filter(|(name, _)| !["assign", "remove"].contains(name))
    {
        let applied = run(&list, &M1, &[one]).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        let step = get(&applied.checklist, "i1");
        assert_eq!(step.updated_by_session.as_deref(), Some("m1"), "{name}");
        assert_eq!(applied.checklist.rev, list.rev + 1, "{name}");
    }
}

#[test]
fn a_manager_may_remove_its_own_step_when_no_other_session_depends_on_it() {
    let mut list = tree();
    list.items.retain(|i| i.id != "i4");
    let applied = run(&list, &M1, &[op(json!({"op": "remove", "id": "i1"}))]).unwrap();
    assert!(applied.checklist.items.iter().all(|i| i.id != "i1"));
}

#[test]
fn a_manager_is_refused_every_op_on_another_managers_step_and_on_an_unassigned_one() {
    let list = tree();
    for id in ["i2", "i3"] {
        for (name, one) in each_op_on(id) {
            assert_eq!(
                run(&list, &M1, &[one]).unwrap_err(),
                not_assignee(&[id]),
                "{name} on {id}"
            );
        }
    }
}

#[test]
fn a_manager_may_not_assign_even_its_own_step() {
    let list = tree();
    let assign = op(json!({"op": "assign", "id": "i1", "assignee": null}));
    assert_eq!(
        run(&list, &M1, &[assign]).unwrap_err(),
        not_assignee(&["i1"])
    );
}

#[test]
fn one_out_of_scope_op_refuses_the_whole_call_and_lists_every_such_step_once() {
    let list = tree();
    let before = list.clone();
    let ops = [
        op(json!({"op": "setStatus", "id": "i1", "status": "in_progress"})),
        op(json!({"op": "setStatus", "id": "i2", "status": "in_progress"})),
        op(json!({"op": "setValue", "id": "i3", "value": "v"})),
        op(json!({"op": "setValue", "id": "i2", "value": "v"})),
    ];
    assert_eq!(
        run(&list, &M1, &ops).unwrap_err(),
        not_assignee(&["i2", "i3"])
    );
    assert_eq!(list, before);
}

#[test]
fn a_managers_add_carries_its_own_assignee_whatever_the_op_says() {
    let list = tree();
    let ops = [
        op(json!({"op": "add", "item": {"text": "mine"}})),
        op(json!({"op": "add", "item": {"text": "not mine", "assignee": "m2"}})),
        op(json!({"op": "add", "item": {"text": "the director's", "assignee": null}})),
    ];
    let applied = run(&list, &M1, &ops).unwrap();
    assert_eq!(applied.added_ids.len(), 3);
    for id in &applied.added_ids {
        let step = get(&applied.checklist, id);
        assert_eq!(step.assignee.as_deref(), Some("m1"));
        assert_eq!(step.updated_by_session.as_deref(), Some("m1"));
    }
}

#[test]
fn removing_a_step_that_another_sessions_step_waits_on_is_refused_with_that_dependent() {
    let list = tree();
    let remove = op(json!({"op": "remove", "id": "i1"}));
    assert_eq!(
        run(&list, &M1, &[remove]).unwrap_err(),
        not_assignee(&["i4"])
    );
}

#[test]
fn the_remove_cascade_reaches_only_its_own_dependents() {
    let mut list = tree();
    list.items.retain(|i| i.id != "i4");
    let mut own = assigned("i5", "m1");
    own.depends_on = vec!["i1".into()];
    list.items.push(own);
    let applied = run(&list, &M1, &[op(json!({"op": "remove", "id": "i1"}))]).unwrap();
    assert!(get(&applied.checklist, "i5").depends_on.is_empty());
}

#[test]
fn a_managers_step_may_depend_on_another_sessions_step() {
    let list = tree();
    let edit = op(json!({"op": "edit", "id": "i1", "dependsOn": ["i2"]}));
    let applied = run(&list, &M1, &[edit]).unwrap();
    assert_eq!(get(&applied.checklist, "i1").depends_on, ["i2"]);
}

#[test]
fn an_id_that_names_no_step_is_answered_by_the_engine_not_the_role_gate() {
    let list = tree();
    let ghost = op(json!({"op": "setStatus", "id": "i9", "status": "in_progress"}));
    assert_eq!(
        run(&list, &M1, &[ghost]).unwrap_err(),
        ChecklistError::item(ErrorCode::UnknownItem, "i9")
    );
}

#[test]
fn a_manager_keeps_the_gates_the_agent_engine_holds() {
    let mut list = tree();
    list.items[0] = completed("i1", crate::checklist::model::Actor::Agent);
    list.items[0].assignee = Some("m1".into());
    list.items[0].status = ItemStatus::Complete;
    let tick = op(json!({"op": "setStatus", "id": "i1", "status": "in_progress"}));
    assert_eq!(
        run(&list, &M1, &[tick]).unwrap_err(),
        ChecklistError::item(ErrorCode::ItemComplete, "i1")
    );
}

#[test]
fn a_manager_cannot_quote_a_base_rev_it_was_never_issued() {
    let mut list = tree();
    list.cursor_mut("m1").issued_seen_rev = 0;
    let tick = op(json!({"op": "setStatus", "id": "i1", "status": "in_progress"}));
    assert_eq!(
        apply_scoped(&list, &M1, &children(), list.rev, &[tick]).unwrap_err(),
        ChecklistError::items(ErrorCode::Conflict, vec!["i1".into()])
    );
}

#[test]
fn the_director_changes_any_step_and_is_stamped() {
    let list = tree();
    for id in ["i1", "i2", "i3"] {
        for (name, one) in each_op_on(id)
            .into_iter()
            .filter(|(name, _)| *name != "remove")
        {
            let applied = run(&list, &DIRECTOR, &[one]).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            assert_eq!(
                get(&applied.checklist, id).updated_by_session.as_deref(),
                Some("d1"),
                "{name} on {id}"
            );
        }
    }
}

#[test]
fn the_director_assigns_to_a_live_child_or_clears_and_nothing_else() {
    let list = tree();
    let to_m2 = op(json!({"op": "assign", "id": "i3", "assignee": "m2"}));
    let applied = run(&list, &DIRECTOR, &[to_m2]).unwrap();
    assert_eq!(
        get(&applied.checklist, "i3").assignee.as_deref(),
        Some("m2")
    );

    let clear = op(json!({"op": "assign", "id": "i1", "assignee": null}));
    let applied = run(&list, &DIRECTOR, &[clear]).unwrap();
    assert_eq!(get(&applied.checklist, "i1").assignee, None);

    let invalid = ChecklistError::field(ErrorCode::InvalidAssignee, "assignee");
    for bad in ["m9", "d1", ""] {
        let assign = op(json!({"op": "assign", "id": "i3", "assignee": bad}));
        assert_eq!(
            run(&list, &DIRECTOR, &[assign]).unwrap_err(),
            invalid,
            "{bad}"
        );
    }
    let add = op(json!({"op": "add", "item": {"text": "t", "assignee": "m9"}}));
    assert_eq!(run(&list, &DIRECTOR, &[add]).unwrap_err(), invalid);
}

#[test]
fn the_director_adds_a_step_assigned_to_a_live_child() {
    let list = tree();
    let add = op(json!({"op": "add", "item": {"text": "t", "assignee": "m2"}}));
    let applied = run(&list, &DIRECTOR, &[add]).unwrap();
    assert_eq!(
        get(&applied.checklist, &applied.added_ids[0])
            .assignee
            .as_deref(),
        Some("m2")
    );
}

#[test]
fn a_session_that_is_neither_director_nor_manager_cannot_write() {
    let list = tree();
    let before = list.clone();
    for (name, one) in each_op_on("i1") {
        assert_eq!(
            run(&list, &STAFF, &[one]).unwrap_err(),
            ChecklistError::new(ErrorCode::ReadOnlyRole),
            "{name}"
        );
    }
    let add = op(json!({"op": "add", "item": {"text": "t"}}));
    assert_eq!(
        run(&list, &STAFF, &[add]).unwrap_err(),
        ChecklistError::new(ErrorCode::ReadOnlyRole)
    );
    assert_eq!(list, before);
}

#[test]
fn an_empty_or_oversize_batch_is_refused_before_any_role_check() {
    let list = tree();
    assert_eq!(
        run(&list, &STAFF, &[]).unwrap_err(),
        ChecklistError::field(ErrorCode::InvalidInput, "ops")
    );
}

/// A list the Director has changed since rev 2: `i1` is m1's and carries rev 5, and m1 has not read it.
fn list_before_a_manager_first_reads() -> Checklist {
    let mut list = checklist(vec![assigned("i1", "m1")]);
    list.items[0].rev = 5;
    list.rev = 5;
    list
}

#[test]
fn a_new_manager_may_update_its_step_quoting_the_current_rev_without_a_prior_get() {
    let mut list = list_before_a_manager_first_reads();
    list.ensure_reader("m1");
    let set = op(json!({"op": "setStatus", "id": "i1", "status": "in_progress"}));

    let applied = apply_scoped(&list, &M1, &children(), 5, &[set]).unwrap();

    assert_eq!(get(&applied.checklist, "i1").status, ItemStatus::InProgress);
}

#[test]
fn a_new_manager_quoting_a_rev_older_than_a_change_to_its_step_still_conflicts() {
    let mut list = list_before_a_manager_first_reads();
    list.ensure_reader("m1");
    let set = op(json!({"op": "setStatus", "id": "i1", "status": "in_progress"}));

    let err = apply_scoped(&list, &M1, &children(), 2, &[set]).unwrap_err();

    assert_eq!(
        err,
        ChecklistError::items(ErrorCode::Conflict, vec!["i1".into()])
    );
}
