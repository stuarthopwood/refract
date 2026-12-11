use std::collections::HashMap;
use std::sync::Mutex;

use super::*;
use crate::checklist::auto_run::{plan_run, state, AutoRunState, RunPlan};
use crate::checklist::model::{AutoRun, AutoRunWhen, ChecklistItem, TimerEntry};
use crate::checklist::test_support::{checklist, item};
use crate::checklist::time_box::iso;
use crate::checklist::timers::find_entry;

const M: i64 = 60_000;
/// The instant every step in these tests is due: well after the epoch so `now` is never negative.
const AT: i64 = 1_000 * M;

fn run_step(id: &str) -> ChecklistItem {
    let mut step = item(id);
    step.auto_run = Some(AutoRun {
        when: AutoRunWhen::At,
        at: Some(iso(AT)),
    });
    step
}

fn scheduled(item_id: &str, rev: u64) -> ScheduledRun {
    ScheduledRun {
        checklist_id: "p1".into(),
        item_id: item_id.into(),
        rev,
        instant: AT,
    }
}

/// Answers `Sent` unless the step has an outcome set, and records every call in order.
#[derive(Default)]
struct FakeSink {
    outcomes: Mutex<HashMap<String, RunOutcome>>,
    calls: Mutex<Vec<String>>,
}

impl FakeSink {
    fn answering(item_id: &str, outcome: RunOutcome) -> Self {
        let sink = Self::default();
        sink.outcomes
            .lock()
            .unwrap()
            .insert(item_id.to_string(), outcome);
        sink
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

impl RunSink for FakeSink {
    async fn run(&self, _session: &str, _checklist: &str, item_id: &str, _rev: u64) -> RunOutcome {
        self.calls.lock().unwrap().push(item_id.to_string());
        self.outcomes
            .lock()
            .unwrap()
            .get(item_id)
            .copied()
            .unwrap_or(RunOutcome::Sent)
    }
}

struct Rig {
    store: ChecklistStore,
    live: LiveSession,
    _dir: tempfile::TempDir,
}

impl Rig {
    async fn new(items: Vec<ChecklistItem>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = ChecklistStore::new(dir.path().to_path_buf());
        let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
        store
            .apply(&live, |file| {
                file.active = Some(checklist(items));
                Ok(())
            })
            .await
            .unwrap();
        Self {
            store,
            live,
            _dir: dir,
        }
    }

    /// What the scheduler does on one pass: steps the planner sends, in checklist order, one at a time.
    async fn pass(&self, sink: &FakeSink, now: i64) {
        let ripe: Vec<ScheduledRun> = self
            .store
            .read(&self.live, |file| {
                let list = file.active.as_ref().unwrap();
                list.items
                    .iter()
                    .filter(|i| {
                        plan_run(i, find_entry(file, &list.id, &i.id), now, false) == RunPlan::Send
                    })
                    .map(|i| scheduled(&i.id, list.rev))
                    .collect()
            })
            .await
            .unwrap();
        for run in ripe {
            dispatch(&self.store, &self.live, sink, &run, now).await;
        }
    }

    async fn entry(&self, id: &str) -> Option<TimerEntry> {
        self.store
            .read(&self.live, |file| find_entry(file, "p1", id).cloned())
            .await
            .unwrap()
    }

    async fn run_state(&self, id: &str, now: i64) -> AutoRunState {
        self.store
            .read(&self.live, |file| {
                let step = &file
                    .active
                    .as_ref()
                    .unwrap()
                    .items
                    .iter()
                    .find(|i| i.id == id);
                state(step.unwrap(), find_entry(file, "p1", id), now)
            })
            .await
            .unwrap()
    }
}

#[tokio::test]
async fn a_failed_send_stamps_missed_once_and_no_later_pass_retries() {
    let rig = Rig::new(vec![run_step("i1")]).await;
    let sink = FakeSink::answering("i1", RunOutcome::Failed);

    for pass in 0..10 {
        rig.pass(&sink, AT + 1_000 + pass * 1_000).await;
    }

    assert_eq!(sink.calls(), ["i1"]);
    let entry = rig.entry("i1").await.unwrap();
    assert!(entry.run_missed_at.is_some() && entry.run_fired_at.is_none());
    assert_eq!(rig.run_state("i1", AT + 20_000).await, AutoRunState::Missed);
}

#[tokio::test]
async fn a_failure_clears_a_stamp_that_said_the_step_was_sent() {
    let rig = Rig::new(vec![run_step("i1")]).await;
    rig.store
        .apply(&rig.live, |file| {
            crate::checklist::timers::stamp_run_fired(file, "p1", "i1", AT);
            Ok(())
        })
        .await
        .unwrap();

    let outcome = dispatch(
        &rig.store,
        &rig.live,
        &FakeSink::answering("i1", RunOutcome::Failed),
        &scheduled("i1", 1),
        AT + 1_000,
    )
    .await;

    assert_eq!(outcome, RunOutcome::Failed);
    assert_eq!(rig.run_state("i1", AT + 2_000).await, AutoRunState::Missed);
}

#[tokio::test]
async fn sent_and_held_both_count_as_run_and_are_never_sent_again() {
    for outcome in [RunOutcome::Sent, RunOutcome::Held] {
        let rig = Rig::new(vec![run_step("i1")]).await;
        let sink = FakeSink::answering("i1", outcome);

        for pass in 0..10 {
            rig.pass(&sink, AT + 1_000 + pass * 1_000).await;
        }

        assert_eq!(sink.calls(), ["i1"], "{outcome:?}");
        let entry = rig.entry("i1").await.unwrap();
        assert!(entry.run_fired_at.is_some() && entry.run_missed_at.is_none());
        assert_eq!(rig.run_state("i1", AT + 20_000).await, AutoRunState::Ran);
    }
}

#[tokio::test]
async fn a_failed_step_does_not_stop_the_steps_after_it() {
    let rig = Rig::new(vec![run_step("i1"), run_step("i2"), run_step("i3")]).await;
    let sink = FakeSink::answering("i1", RunOutcome::Failed);

    rig.pass(&sink, AT + 1_000).await;

    assert_eq!(sink.calls(), ["i1", "i2", "i3"]);
    assert_eq!(rig.run_state("i1", AT + 2_000).await, AutoRunState::Missed);
    assert_eq!(rig.run_state("i2", AT + 2_000).await, AutoRunState::Ran);
    assert_eq!(rig.run_state("i3", AT + 2_000).await, AutoRunState::Ran);
}

#[tokio::test]
async fn a_session_deleted_during_the_send_still_reports_the_outcome() {
    let rig = Rig::new(vec![run_step("i1")]).await;
    rig.store.discard("s1").await.unwrap();

    let outcome = dispatch(
        &rig.store,
        &rig.live,
        &FakeSink::default(),
        &scheduled("i1", 1),
        AT + 1_000,
    )
    .await;

    assert_eq!(outcome, RunOutcome::Sent);
}

struct SlowSink;

impl RunSink for SlowSink {
    async fn run(&self, _: &str, _: &str, _: &str, _: u64) -> RunOutcome {
        tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        RunOutcome::Sent
    }
}

#[tokio::test(start_paused = true)]
async fn a_slow_send_is_waited_for_and_stamped_with_its_own_outcome() {
    let rig = Rig::new(vec![run_step("i1")]).await;

    let outcome = dispatch(&rig.store, &rig.live, &SlowSink, &scheduled("i1", 1), AT).await;

    assert_eq!(outcome, RunOutcome::Sent);
    assert_eq!(rig.run_state("i1", AT + 1_000).await, AutoRunState::Ran);
}

#[tokio::test]
async fn a_stamp_that_could_not_be_written_is_retried_without_sending_the_turn_again() {
    let rig = Rig::new(vec![run_step("i1")]).await;
    let sink = FakeSink::default();
    // The Session is gone, so the stamp write fails; the turn was still handed over.
    rig.store.discard("s1").await.unwrap();
    dispatch(&rig.store, &rig.live, &sink, &scheduled("i1", 1), AT).await;
    dispatch(&rig.store, &rig.live, &sink, &scheduled("i1", 1), AT).await;

    assert_eq!(sink.calls(), ["i1"]);
}
