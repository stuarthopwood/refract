// `checklist.runNow`: the Run now turn for an armed, ran or missed step.

use super::tests::{file, host, seed, FakeHost};
use super::*;
use crate::checklist::auto_run::{state, AutoRunState};
use crate::checklist::model::{AutoRun, AutoRunWhen, ChecklistItem, ItemStatus};
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, completed, item};
use crate::checklist::time_box::iso;

const NOW: i64 = 1_800_000_000_000;
const MINUTE: i64 = 60_000;

fn timed(at_ms: i64) -> ChecklistItem {
    ChecklistItem {
        auto_run: Some(AutoRun {
            when: AutoRunWhen::At,
            at: Some(iso(at_ms)),
        }),
        ..item("i1")
    }
}

fn entry(fired: Option<i64>, missed: Option<i64>) -> TimerEntry {
    TimerEntry {
        checklist_id: "p1".into(),
        item_id: "i1".into(),
        warned_at: None,
        due_fired_at: None,
        snoozed_until: None,
        run_fired_at: fired.map(iso),
        run_missed_at: missed.map(iso),
    }
}

async fn seed_timers(host: &FakeHost, timers: Vec<TimerEntry>) {
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&live, move |file| {
            file.timers = timers;
            Ok(())
        })
        .await
        .unwrap();
}

async fn run_now(host: &FakeHost) -> Value {
    run_now_with(host, "s1", "p1", "i1", 1, NOW).await.unwrap()
}

fn run_state(file: &ChecklistFile) -> AutoRunState {
    let list = file.active.as_ref().unwrap();
    state(&list.items[0], file.timers.first(), NOW)
}

#[tokio::test]
async fn run_now_steers_a_run_now_turn_on_an_armed_ran_or_missed_step() {
    let cases = [
        ("armed", NOW + 10 * MINUTE, None),
        ("ran", NOW - MINUTE, Some(entry(Some(NOW - MINUTE), None))),
        (
            "missed",
            NOW - 3 * 60 * MINUTE,
            Some(entry(None, Some(NOW - 2 * 60 * MINUTE))),
        ),
    ];
    for (name, at, timers) in cases {
        let host = host(true, Ok(MessageDelivery::Sent));
        seed(&host, checklist(vec![timed(at)])).await;
        seed_timers(&host, timers.into_iter().collect()).await;
        let out = run_now(&host).await;
        assert_eq!(out["delivery"], "sent", "{name}");
        assert_eq!(*host.steered.lock().unwrap(), [true], "{name}");
        let after = file(&host).await;
        assert_eq!(
            after.send_records[0].trigger,
            Some(Trigger::RunNow),
            "{name}"
        );
        assert_eq!(
            after.active.as_ref().unwrap().items[0].status,
            ItemStatus::InProgress
        );
    }
}

#[tokio::test]
async fn a_missed_step_is_not_missed_after_run_now() {
    // Late enough that the step reads Missed with no stamp at all.
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![timed(NOW - 3 * 60 * MINUTE)])).await;
    assert_eq!(run_state(&file(&host).await), AutoRunState::Missed);
    run_now(&host).await;
    let after = file(&host).await;
    assert_eq!(run_state(&after), AutoRunState::Ran);
    assert_eq!(after.timers[0].run_missed_at, None);
}

#[tokio::test]
async fn a_second_press_while_the_first_is_pending_sends_nothing() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![timed(NOW - MINUTE)])).await;
    run_now(&host).await;
    let again = run_now(&host).await;
    assert_eq!(again["error"]["code"], "not_agent_completable");
    assert_eq!(host.delivered_to.lock().unwrap().len(), 1);
    assert_eq!(file(&host).await.send_records.len(), 1);
}

#[tokio::test]
async fn a_failed_send_restores_the_step_and_leaves_it_missed() {
    let missed_entry = entry(None, Some(NOW - 2 * 60 * MINUTE));
    for code in ["prompt-failed", "agent-not-running"] {
        let host = host(true, Err(code));
        seed(&host, checklist(vec![timed(NOW - 3 * 60 * MINUTE)])).await;
        seed_timers(&host, vec![missed_entry.clone()]).await;
        let err = run_now_with(&host, "s1", "p1", "i1", 1, NOW)
            .await
            .unwrap_err();
        assert_eq!(err.code, "prompt-failed", "{code}");
        let after = file(&host).await;
        assert_eq!(
            after.active.as_ref().unwrap().items[0].status,
            ItemStatus::Upcoming
        );
        assert!(after.send_records.is_empty() && after.pending_complete.is_empty());
        assert_eq!(after.timers, std::slice::from_ref(&missed_entry), "{code}");
        assert_eq!(run_state(&after), AutoRunState::Missed, "{code}");
    }
}

#[tokio::test]
async fn a_failed_send_on_a_step_with_no_timers_leaves_none() {
    let host = host(true, Err("prompt-failed"));
    seed(&host, checklist(vec![timed(NOW - 3 * 60 * MINUTE)])).await;
    run_now_with(&host, "s1", "p1", "i1", 1, NOW)
        .await
        .unwrap_err();
    assert!(file(&host).await.timers.is_empty());
}

#[tokio::test]
async fn a_complete_or_non_agent_completable_step_is_refused_and_untouched() {
    let not_completable = ChecklistItem {
        agent_completable: false,
        ..timed(NOW - MINUTE)
    };
    let done = ChecklistItem {
        auto_run: timed(NOW - MINUTE).auto_run,
        ..completed("i1", Actor::Agent)
    };
    for step in [not_completable, done] {
        let host = host(true, Ok(MessageDelivery::Sent));
        seed(&host, checklist(vec![step])).await;
        let out = run_now(&host).await;
        assert_eq!(out["error"]["code"], "not_agent_completable");
        assert!(host.delivered_to.lock().unwrap().is_empty());
        let after = file(&host).await;
        assert!(after.timers.is_empty() && after.send_records.is_empty());
    }
}

#[tokio::test]
async fn run_now_on_a_step_without_a_run_records_no_timers() {
    let host = host(true, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![item("i1")])).await;
    run_now(&host).await;
    assert!(file(&host).await.timers.is_empty());
}

#[tokio::test]
async fn run_now_for_a_session_with_no_agent_is_refused_and_restores_nothing() {
    let missed_entry = entry(None, Some(NOW - 2 * 60 * MINUTE));
    let host = host(false, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![timed(NOW - 3 * 60 * MINUTE)])).await;
    seed_timers(&host, vec![missed_entry.clone()]).await;
    let before = file(&host).await;

    let err = run_now_with(&host, "s1", "p1", "i1", 1, NOW)
        .await
        .unwrap_err();

    assert_eq!(err.code, "agent-not-running");
    assert!(host.delivered_to.lock().unwrap().is_empty());
    let after = file(&host).await;
    assert_eq!(after.timers, std::slice::from_ref(&missed_entry));
    assert!(after.send_records.is_empty() && after.pending_complete.is_empty());
    assert_eq!(
        after.active.as_ref().unwrap().rev,
        before.active.as_ref().unwrap().rev
    );
    assert_eq!(run_state(&after), AutoRunState::Missed);
}

#[tokio::test]
async fn a_scheduled_send_for_a_session_with_no_agent_sends_nothing_and_changes_nothing() {
    let host = host(false, Ok(MessageDelivery::Sent));
    seed(&host, checklist(vec![timed(NOW - MINUTE)])).await;
    let before = file(&host).await;

    let err = item_message_with(
        &host,
        "s1",
        "p1",
        "i1",
        1,
        SendAction::Complete,
        None,
        Some(Trigger::Scheduled),
        true,
    )
    .await
    .unwrap_err();

    assert_eq!(err.code, "agent-not-running");
    assert!(host.delivered_to.lock().unwrap().is_empty());
    let after = file(&host).await;
    assert_eq!(
        after.active.as_ref().unwrap().rev,
        before.active.as_ref().unwrap().rev
    );
    assert!(after.send_records.is_empty() && after.timers.is_empty());
}

#[tokio::test]
async fn a_scheduled_run_steers_the_complete_turn_and_reports_sent_or_held() {
    for (delivery, expected) in [
        (MessageDelivery::Sent, RunOutcome::Sent),
        (MessageDelivery::Queued, RunOutcome::Sent),
        (MessageDelivery::Held, RunOutcome::Held),
    ] {
        let host = host(true, Ok(delivery));
        seed(&host, checklist(vec![timed(NOW - MINUTE)])).await;

        let outcome = scheduled_run_with(&host, "s1", "p1", "i1", 1).await;

        assert_eq!(outcome, expected, "{delivery:?}");
        assert_eq!(*host.steered.lock().unwrap(), [true]);
        let after = file(&host).await;
        assert_eq!(after.send_records[0].trigger, Some(Trigger::Scheduled));
        assert_eq!(
            after.active.as_ref().unwrap().items[0].status,
            ItemStatus::InProgress
        );
    }
}

#[tokio::test]
async fn a_scheduled_run_that_cannot_be_delivered_or_is_refused_fails_and_restores_the_step() {
    let delivery_fails = host(true, Err("prompt-failed"));
    let no_agent = host(false, Ok(MessageDelivery::Sent));
    for host in [delivery_fails, no_agent] {
        seed(&host, checklist(vec![timed(NOW - MINUTE)])).await;

        let outcome = scheduled_run_with(&host, "s1", "p1", "i1", 1).await;

        assert_eq!(outcome, RunOutcome::Failed);
        let after = file(&host).await;
        assert_eq!(
            after.active.as_ref().unwrap().items[0].status,
            ItemStatus::Upcoming
        );
        assert!(after.send_records.is_empty() && after.pending_complete.is_empty());
    }

    // A step that is already complete is refused, which is Failed too and sends nothing.
    let host = host(true, Ok(MessageDelivery::Sent));
    let done = ChecklistItem {
        auto_run: timed(NOW - MINUTE).auto_run,
        ..completed("i1", Actor::Agent)
    };
    seed(&host, checklist(vec![done])).await;
    assert_eq!(
        scheduled_run_with(&host, "s1", "p1", "i1", 1).await,
        RunOutcome::Failed
    );
    assert!(host.delivered_to.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_scheduled_run_and_run_now_racing_for_one_step_send_one_turn() {
    let scheduled_first = host(true, Ok(MessageDelivery::Sent));
    seed(&scheduled_first, checklist(vec![timed(NOW - MINUTE)])).await;
    assert_eq!(
        scheduled_run_with(&scheduled_first, "s1", "p1", "i1", 1).await,
        RunOutcome::Sent
    );
    let refused = run_now(&scheduled_first).await;
    assert_eq!(refused["error"]["code"], "not_agent_completable");
    assert_eq!(scheduled_first.delivered_to.lock().unwrap().len(), 1);

    let run_now_first = host(true, Ok(MessageDelivery::Sent));
    seed(&run_now_first, checklist(vec![timed(NOW - MINUTE)])).await;
    run_now(&run_now_first).await;
    assert_eq!(
        scheduled_run_with(&run_now_first, "s1", "p1", "i1", 1).await,
        RunOutcome::Failed
    );
    assert_eq!(run_now_first.delivered_to.lock().unwrap().len(), 1);
    assert_eq!(file(&run_now_first).await.send_records.len(), 1);
}
