// Story #2644 scenarios, one test per acceptance scenario, on the alarm rig's fake clock and sink.
// Scenarios that live below or above the scheduler are covered where their seam is:
//   US1.3 (stamped as started) and US3.3 (Run now): ipc/checklist_item_run_now.test.rs
//   US2.1 to US2.5 (wake, steer, no hold, no early stop, paused): session/agent/chat_scheduled.test.rs
//   US3.5 (a Session never opened): checklist/launch_scan.test.rs

use serde_json::json;

use super::*;
use crate::checklist::agent_ops::apply_agent;
use crate::checklist::auto_run::states;
use crate::checklist::auto_run_ops::{reconcile, settle_run_now};
use crate::checklist::developer_ops::{apply_developer, apply_developer_at};
use crate::checklist::ops::ErrorCode;
use crate::checklist::result::message;
use crate::checklist::test_support::{op, READER};

fn due_run(id: &str, due: i64) -> ChecklistItem {
    run_step(id, AutoRunWhen::Due, TimeBox::Due { at: iso(due) }, None)
}

fn runs(rig: &Rig) -> Vec<String> {
    rig.sink.take_runs()
}

fn announced_once(rig: &Rig, expected: AutoRunState) {
    assert_eq!(
        rig.sink.take_announced(),
        vec![vec![("i1".to_string(), expected)]]
    );
}

#[tokio::test]
async fn us1_1_a_step_with_a_run_at_due_time_sends_one_turn_when_the_clock_reaches_it() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;

    rig.clock.set(DUE - 1_000);
    assert_eq!(rig.pass().await, Duration::from_millis(1_000));
    assert!(runs(&rig).is_empty());
    rig.at(DUE).await;

    assert_eq!(runs(&rig), ["i1"]);
    announced_once(&rig, AutoRunState::Ran);
}

#[tokio::test]
async fn us1_2_a_window_step_runs_at_the_window_start_not_at_its_end() {
    let window = TimeBox::Window {
        start: iso(DUE),
        end: iso(DUE + 60 * M),
    };
    let step = run_step("i1", AutoRunWhen::WindowStart, window, None);
    let mut rig = Rig::new(vec![step], DUE - 10 * M).await;

    rig.at(DUE).await;
    assert_eq!(runs(&rig), ["i1"]);
    rig.at(DUE + 30 * M).await;
    rig.at(DUE + 60 * M).await;

    assert!(runs(&rig).is_empty());
    assert_eq!(rig.timers().await[0].run_fired_at, Some(iso(DUE)));
}

#[tokio::test]
async fn us1_3_a_duration_step_runs_at_the_set_time_without_having_started() {
    let step = run_step(
        "i1",
        AutoRunWhen::At,
        TimeBox::Duration { minutes: 30 },
        Some(DUE),
    );
    let mut rig = Rig::new(vec![step], DUE - 10 * M).await;

    rig.at(DUE - 1_000).await;
    assert!(runs(&rig).is_empty());
    rig.at(DUE).await;

    assert_eq!(runs(&rig), ["i1"]);
}

#[tokio::test]
async fn us1_4_a_step_that_already_ran_is_not_sent_again_by_a_pass_or_a_restart() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    rig.at(DUE).await;
    assert_eq!(runs(&rig), ["i1"]);
    rig.sink.take_announced();

    rig.at(DUE + M).await;
    rig.seen.clear();
    rig.at(DUE + 10_000 + M).await;
    rig.seen.clear();
    rig.at(DUE + 30 * M).await;

    assert!(runs(&rig).is_empty());
    assert!(rig.sink.take_announced().is_empty());
    assert_eq!(rig.timers().await[0].run_fired_at, Some(iso(DUE)));
}

#[test]
fn us1_5_setting_a_moment_that_has_passed_is_refused_and_points_to_run_now() {
    let list = checklist(vec![due_step("i1", DUE, None)]);
    let set = op(json!({"op": "setAutoRun", "id": "i1", "autoRun": {"when": "due"}}));

    let err = apply_developer_at(&list, list.rev, &set, DUE + M).unwrap_err();

    assert_eq!(err.code, ErrorCode::MomentPassed);
    assert!(message(err.code).contains("Run now"));
    assert!(apply_developer_at(&list, list.rev, &set, DUE - M).is_ok());
}

#[tokio::test]
async fn us2_6_a_send_that_cannot_start_leaves_the_step_missed_and_is_never_retried() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    *rig.sink.failing.lock().unwrap() = true;

    rig.at(DUE).await;
    assert_eq!(runs(&rig), ["i1"]);
    announced_once(&rig, AutoRunState::Missed);
    rig.at(DUE + M).await;
    rig.seen.clear();
    rig.at(DUE + 5 * M).await;

    assert!(runs(&rig).is_empty());
    let timers = rig.timers().await;
    assert!(timers[0].run_fired_at.is_none() && timers[0].run_missed_at.is_some());
}

#[tokio::test]
async fn us3_1_a_moment_that_passed_while_closed_is_missed_and_the_agent_gets_nothing() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;

    rig.seen.clear();
    rig.at(DUE + 45 * M).await;

    assert!(runs(&rig).is_empty());
    announced_once(&rig, AutoRunState::Missed);
}

#[tokio::test]
async fn us3_2_a_wake_more_than_two_minutes_late_is_missed_not_fired() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;

    rig.at(DUE + 2 * M + 1).await;

    assert!(runs(&rig).is_empty());
    announced_once(&rig, AutoRunState::Missed);
}

#[tokio::test]
async fn us3_4_turning_the_run_off_or_completing_a_missed_step_clears_its_missed_state() {
    let mut rig = Rig::new(vec![due_run("i1", DUE), due_run("i2", DUE)], DUE - 10 * M).await;
    rig.seen.clear();
    rig.at(DUE + 5 * M).await;
    let missed = |rig: &Rig| rig.sink.announced.lock().unwrap().last().cloned().unwrap();
    assert!(missed(&rig).iter().all(|(_, s)| *s == AutoRunState::Missed));

    let off = op(json!({"op": "setAutoRun", "id": "i1", "autoRun": null}));
    let done = op(json!({"op": "setStatus", "id": "i2", "status": "complete"}));
    rig.edit(move |file| {
        let list = file.active.as_ref().unwrap();
        let after_off = apply_developer_at(list, list.rev, &off, DUE + 5 * M).unwrap();
        let after_done = apply_developer(&after_off.checklist, after_off.checklist.rev, &done);
        file.active = Some(after_done.unwrap().checklist);
    })
    .await;

    let live = rig.sink.live("s1").await.unwrap();
    let states = rig
        .store
        .read(&live, |file| states(file, DUE + 5 * M))
        .await
        .unwrap();
    assert!(states.is_empty(), "{states:?}");
}

#[tokio::test]
async fn us3_3_run_now_before_the_moment_settles_the_arming_so_the_moment_sends_nothing() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    rig.edit(|file| settle_run_now(file, "p1", "i1", DUE - 5 * M))
        .await;

    rig.at(DUE).await;
    rig.at(DUE + M).await;

    assert!(runs(&rig).is_empty());
    let live = rig.sink.live("s1").await.unwrap();
    let ran = rig
        .store
        .read(&live, |file| states(file, DUE + M))
        .await
        .unwrap();
    assert_eq!(ran, vec![("i1".to_string(), AutoRunState::Ran)]);
}

#[tokio::test]
async fn us4_1_turning_the_run_off_before_the_moment_sends_nothing() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    rig.edit(|file| file.active.as_mut().unwrap().items[0].auto_run = None)
        .await;

    rig.at(DUE).await;

    assert!(runs(&rig).is_empty());
    assert!(rig.sink.take_announced().is_empty());
}

#[tokio::test]
async fn us4_2_a_step_completed_first_by_the_agent_or_the_developer_sends_nothing() {
    let mut rig = Rig::new(vec![due_run("i1", DUE), due_run("i2", DUE)], DUE - 10 * M).await;
    let by_agent = op(json!({"op": "setStatus", "id": "i1", "status": "complete"}));
    let by_hand = op(json!({"op": "setStatus", "id": "i2", "status": "complete"}));
    rig.edit(move |file| {
        let list = file.active.as_ref().unwrap();
        let agent = apply_agent(list, READER, list.rev, &[by_agent]).unwrap();
        let hand = apply_developer(&agent.checklist, agent.checklist.rev, &by_hand).unwrap();
        file.active = Some(hand.checklist);
    })
    .await;

    rig.at(DUE).await;

    assert!(runs(&rig).is_empty());
    assert!(rig.sink.take_announced().is_empty());
}

#[tokio::test]
async fn us4_3_a_step_that_stops_qualifying_loses_its_run_and_sends_nothing() {
    type Break = fn(&mut ChecklistItem);
    let cases: [(&str, Break); 3] = [
        ("owner_human", |i| {
            i.owner = crate::checklist::model::ItemOwner::Human
        }),
        ("not_agent_completable", |i| i.agent_completable = false),
        ("time_box_removed", |i| i.time_box = None),
    ];
    for (reason, change) in cases {
        let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
        rig.edit(move |file| {
            let prev = file.active.clone().unwrap();
            let next = file.active.as_mut().unwrap();
            change(&mut next.items[0]);
            assert_eq!(reconcile(&prev, next).cleared, Some(reason));
        })
        .await;

        rig.at(DUE).await;

        assert!(runs(&rig).is_empty(), "{reason}");
    }
}

#[tokio::test]
async fn us4_4_a_moved_time_box_arms_the_new_moment_and_the_old_one_never_fires() {
    let mut rig = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    let moved =
        op(json!({"op": "edit", "id": "i1", "timeBox": {"kind": "due", "at": iso(DUE + 30 * M)}}));
    rig.edit(move |file| {
        let list = file.active.as_ref().unwrap();
        let out = apply_developer_at(list, list.rev, &moved, DUE - 10 * M).unwrap();
        out.reconciled.rearm_timers(file, "p1");
        file.active = Some(out.checklist);
    })
    .await;

    rig.at(DUE).await;
    assert!(runs(&rig).is_empty());
    rig.at(DUE + 30 * M).await;

    assert_eq!(runs(&rig), ["i1"]);
}

#[tokio::test]
async fn us4_5_an_archived_checklist_or_a_deleted_session_sends_nothing() {
    let mut archived = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    archived
        .edit(|file| {
            let list = file.active.take().unwrap();
            file.archived.push(list);
        })
        .await;
    archived.at(DUE).await;
    assert!(runs(&archived).is_empty());

    let mut deleted = Rig::new(vec![due_run("i1", DUE)], DUE - 10 * M).await;
    deleted.store.discard("s1").await.unwrap();
    deleted.at(DUE).await;
    assert!(runs(&deleted).is_empty());
}
