use serde_json::{json, Value};

use super::*;
use crate::checklist::auto_run::{plan_run, RunPlan};
use crate::checklist::developer_ops::apply_developer_at;
use crate::checklist::model::TimerEntry;
use crate::checklist::ops::Applied;
use crate::checklist::test_support::{checklist, get, item, op};
use crate::checklist::timers::{find_entry, stamp_run_fired};

const NOW: i64 = 1_800_000_000_000;
const HOUR: i64 = 3_600_000;

fn timed(id: &str, due: i64) -> ChecklistItem {
    ChecklistItem {
        time_box: Some(TimeBox::Due { at: iso(due) }),
        ..item(id)
    }
}

fn set(list: &Checklist, value: Value) -> Result<Applied, ChecklistError> {
    apply_developer_at(
        list,
        list.rev,
        &op(json!({"op": "setAutoRun", "id": "i1", "autoRun": value})),
        NOW,
    )
}

fn edit(list: &Checklist, fields: Value) -> Applied {
    let mut body = json!({"op": "edit", "id": "i1"});
    for (k, v) in fields.as_object().unwrap() {
        body[k] = v.clone();
    }
    apply_developer_at(list, list.rev, &op(body), NOW).unwrap()
}

fn armed(item: ChecklistItem) -> Checklist {
    checklist(vec![ChecklistItem {
        auto_run: Some(AutoRun {
            when: AutoRunWhen::Due,
            at: None,
        }),
        ..item
    }])
}

fn refusal(list: &Checklist, value: Value) -> (ErrorCode, Option<&'static str>) {
    let err = set(list, value).unwrap_err();
    (err.code, err.field)
}

#[test]
fn setting_a_run_stores_it_bumps_rev_and_lists_the_step_to_rearm() {
    let list = checklist(vec![timed("i1", NOW + HOUR)]);
    let out = set(&list, json!({"when": "due"})).unwrap();
    let step = get(&out.checklist, "i1");
    assert_eq!(
        step.auto_run.as_ref().map(|r| r.when),
        Some(AutoRunWhen::Due)
    );
    assert_eq!((step.rev, out.checklist.rev), (list.rev + 1, list.rev + 1));
    assert_eq!(out.reconciled.rearm, vec!["i1".to_string()]);
    assert_eq!(out.reconciled.cleared, None);
}

#[test]
fn an_at_instant_is_stored_in_the_canonical_format() {
    let list = checklist(vec![timed("i1", NOW + 2 * HOUR)]);
    let out = set(&list, json!({"when": "at", "at": "2027-01-15T10:00:00Z"})).unwrap();
    let at = get(&out.checklist, "i1")
        .auto_run
        .as_ref()
        .unwrap()
        .at
        .clone();
    assert_eq!(at, Some(iso(parse_iso_ms("2027-01-15T10:00:00Z").unwrap())));
}

#[test]
fn null_turns_the_run_off_without_reporting_a_clearing() {
    let list = armed(timed("i1", NOW + HOUR));
    let out = set(&list, Value::Null).unwrap();
    assert_eq!(get(&out.checklist, "i1").auto_run, None);
    assert_eq!(out.reconciled.rearm, vec!["i1".to_string()]);
    assert_eq!(out.reconciled.cleared, None);
}

#[test]
fn each_refusal_names_its_code_and_field() {
    let due = || json!({"when": "due"});
    let mut human = timed("i1", NOW + HOUR);
    human.owner = ItemOwner::Human;
    assert_eq!(
        refusal(&checklist(vec![human]), due()).0,
        ErrorCode::NotAgentCompletable
    );
    let mut manual = timed("i1", NOW + HOUR);
    manual.agent_completable = false;
    assert_eq!(
        refusal(&checklist(vec![manual]), due()).0,
        ErrorCode::NotAgentCompletable
    );
    assert_eq!(
        refusal(&checklist(vec![item("i1")]), due()).0,
        ErrorCode::NoTimeBox
    );
    let mut done = timed("i1", NOW + HOUR);
    done.status = ItemStatus::Complete;
    assert_eq!(
        refusal(&checklist(vec![done]), due()).0,
        ErrorCode::ItemComplete
    );
    let list = checklist(vec![timed("i1", NOW + HOUR)]);
    assert_eq!(
        refusal(&list, json!({"when": "windowStart"})),
        (ErrorCode::InvalidInput, Some("autoRun.when"))
    );
    assert_eq!(
        refusal(&list, json!({"when": "at"})),
        (ErrorCode::InvalidInput, Some("autoRun.at"))
    );
    assert_eq!(
        refusal(&list, json!({"when": "at", "at": "soon"})),
        (ErrorCode::InvalidInput, Some("autoRun.at"))
    );
    assert_eq!(
        refusal(&list, json!({"when": "due", "at": "2027-01-15T08:00:00Z"})),
        (ErrorCode::InvalidInput, Some("autoRun.at"))
    );
    let duration = checklist(vec![ChecklistItem {
        time_box: Some(TimeBox::Duration { minutes: 10 }),
        ..item("i1")
    }]);
    assert_eq!(
        refusal(&duration, due()),
        (ErrorCode::InvalidInput, Some("autoRun.when"))
    );
}

#[test]
fn a_moment_that_has_passed_is_refused() {
    let past_due = checklist(vec![timed("i1", NOW - HOUR)]);
    assert_eq!(
        refusal(&past_due, json!({"when": "due"})).0,
        ErrorCode::MomentPassed
    );
    let list = checklist(vec![timed("i1", NOW + HOUR)]);
    let past_at = iso(NOW - 1);
    assert_eq!(
        refusal(&list, json!({"when": "at", "at": past_at})).0,
        ErrorCode::MomentPassed
    );
    let window = checklist(vec![ChecklistItem {
        time_box: Some(TimeBox::Window {
            start: iso(NOW - HOUR),
            end: iso(NOW + HOUR),
        }),
        ..item("i1")
    }]);
    assert_eq!(
        refusal(&window, json!({"when": "windowStart"})).0,
        ErrorCode::MomentPassed
    );
    assert!(set(&window, json!({"when": "due"})).is_ok());
}

#[test]
fn removing_the_box_or_completing_the_step_clears_the_run_with_its_reason() {
    let list = armed(timed("i1", NOW + HOUR));
    let out = edit(&list, json!({"timeBox": {"kind": "none"}}));
    assert_eq!(get(&out.checklist, "i1").auto_run, None);
    assert_eq!(out.reconciled.cleared, Some("time_box_removed"));
    assert_eq!(out.reconciled.rearm, vec!["i1".to_string()]);

    let done = apply_developer_at(
        &list,
        list.rev,
        &op(json!({"op": "setStatus", "id": "i1", "status": "complete"})),
        NOW,
    )
    .unwrap();
    assert_eq!(get(&done.checklist, "i1").auto_run, None);
    assert_eq!(done.reconciled.cleared, Some("complete"));
}

#[test]
fn a_box_that_no_longer_allows_the_choice_clears_it() {
    let list = armed(timed("i1", NOW + HOUR));
    let out = edit(
        &list,
        json!({"timeBox": {"kind": "duration", "minutes": 10}}),
    );
    assert_eq!(get(&out.checklist, "i1").auto_run, None);
    assert_eq!(out.reconciled.cleared, Some("time_box_changed"));
}

#[test]
fn owner_and_completable_changes_clear_the_run_with_their_reasons() {
    let prev = armed(timed("i1", NOW + HOUR));
    let mut human = prev.clone();
    human.items[0].owner = ItemOwner::Human;
    let out = reconcile(&prev, &mut human);
    assert_eq!(out.cleared, Some("owner_human"));
    assert_eq!(human.items[0].auto_run, None);

    let mut manual = prev.clone();
    manual.items[0].agent_completable = false;
    let out = reconcile(&prev, &mut manual);
    assert_eq!(out.cleared, Some("not_agent_completable"));
    assert_eq!(manual.items[0].auto_run, None);
}

#[test]
fn a_text_edit_keeps_the_run_and_its_stamps() {
    let list = armed(timed("i1", NOW + HOUR));
    let out = edit(&list, json!({"text": "reworded"}));
    assert!(get(&out.checklist, "i1").auto_run.is_some());
    assert!(out.reconciled.rearm.is_empty());
    assert_eq!(out.reconciled.cleared, None);
}

#[test]
fn moving_the_instant_rearms_and_the_old_instant_never_fires() {
    let first = NOW + HOUR;
    let list = armed(timed("i1", first));
    let mut file = ChecklistFile::empty();
    file.active = Some(list.clone());
    stamp_run_fired(&mut file, "p1", "i1", first);
    let stamped: Option<&TimerEntry> = find_entry(&file, "p1", "i1");
    assert_eq!(
        plan_run(&list.items[0], stamped, first, false),
        RunPlan::None
    );

    let later = first + 2 * HOUR;
    let out = edit(&list, json!({"timeBox": {"kind": "due", "at": iso(later)}}));
    out.reconciled.rearm_timers(&mut file, "p1");
    let moved = &out.checklist.items[0];
    let entry = find_entry(&file, "p1", "i1");
    assert!(entry.is_none_or(|e| e.run_fired_at.is_none()));
    assert_eq!(plan_run(moved, entry, first, false), RunPlan::None);
    assert_eq!(plan_run(moved, entry, later, false), RunPlan::Send);
}

#[test]
fn a_text_edit_leaves_the_stamps_so_a_sent_run_is_not_sent_again() {
    let first = NOW + HOUR;
    let list = armed(timed("i1", first));
    let mut file = ChecklistFile::empty();
    file.active = Some(list.clone());
    stamp_run_fired(&mut file, "p1", "i1", first);
    let out = edit(&list, json!({"text": "reworded"}));
    out.reconciled.rearm_timers(&mut file, "p1");
    let entry = find_entry(&file, "p1", "i1");
    assert_eq!(
        plan_run(&out.checklist.items[0], entry, first, false),
        RunPlan::None
    );
}

#[test]
fn the_agent_cannot_set_a_run() {
    let list = checklist(vec![timed("i1", NOW + HOUR)]);
    let err = crate::checklist::agent_ops::apply_agent(
        &list,
        crate::checklist::test_support::READER,
        list.rev,
        &[op(
            json!({"op": "setAutoRun", "id": "i1", "autoRun": {"when": "due"}}),
        )],
    )
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::FieldLocked);
}

fn agent_run(list: &Checklist, ops: Vec<Value>) -> Result<Applied, ChecklistError> {
    let ops: Vec<_> = ops.into_iter().map(op).collect();
    crate::checklist::agent_ops::apply_agent(
        list,
        crate::checklist::test_support::READER,
        list.rev,
        &ops,
    )
}

#[test]
fn an_agent_add_or_edit_carrying_a_run_is_refused_naming_the_field() {
    let list = armed(timed("i1", NOW + HOUR));
    let add = json!({"op": "add", "item": {"text": "n", "autoRun": {"when": "due"}}});
    let edit = json!({"op": "edit", "id": "i1", "autoRun": {"when": "due"}});
    for body in [add, edit] {
        let err = agent_run(&list, vec![body]).unwrap_err();
        assert_eq!(
            (err.code, err.field),
            (ErrorCode::FieldLocked, Some("autoRun"))
        );
    }
}

#[test]
fn an_agent_edit_keeps_the_run_and_completing_the_step_cancels_it() {
    let list = armed(timed("i1", NOW + HOUR));
    let reworded = json!({"op": "edit", "id": "i1", "text": "reworded"});
    let kept = agent_run(&list, vec![reworded]).unwrap();
    assert!(get(&kept.checklist, "i1").auto_run.is_some());
    assert_eq!(kept.reconciled.cleared, None);

    let complete = json!({"op": "setStatus", "id": "i1", "status": "complete"});
    let done = agent_run(&list, vec![complete]).unwrap();
    let step = get(&done.checklist, "i1");
    assert_eq!(step.auto_run, None);
    assert_eq!(done.reconciled.cleared, Some("complete"));
    assert_eq!(plan_run(step, None, NOW + HOUR, false), RunPlan::None);
}
