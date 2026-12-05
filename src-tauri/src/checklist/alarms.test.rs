use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Mutex;

use super::*;
use crate::checklist::model::{Alarm, ItemStatus, TimeBox};
use crate::checklist::test_support::{checklist, item};
use crate::checklist::time_box::iso;
use crate::checklist::timers::snooze_step;

const M: i64 = 60_000;
/// The step's due instant in every test: well after the epoch so `now` never goes negative.
const DUE: i64 = 1_000 * M;

struct FakeClock(AtomicI64);

impl FakeClock {
    fn at(ms: i64) -> Self {
        Self(AtomicI64::new(ms))
    }
    fn set(&self, ms: i64) {
        self.0.store(ms, Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

#[derive(Default)]
struct TestSink {
    raised: Mutex<Vec<RaisedAlarm>>,
}

impl TestSink {
    fn take(&self) -> Vec<(String, AlarmKind)> {
        self.raised
            .lock()
            .unwrap()
            .drain(..)
            .map(|a| (a.item_id, a.kind))
            .collect()
    }
}

impl AlarmSink for TestSink {
    async fn live(&self, id: &str) -> Option<LiveSession> {
        LiveSession::check(id, |_| true, |_| false).ok()
    }
    fn raise(&self, alarm: RaisedAlarm) {
        self.raised.lock().unwrap().push(alarm);
    }
}

fn bell(warn: Option<u32>) -> Option<Alarm> {
    Some(Alarm {
        on: true,
        warn_minutes: warn,
    })
}

fn due_step(id: &str, due: i64, alarm: Option<Alarm>) -> ChecklistItem {
    let mut step = item(id);
    step.time_box = Some(TimeBox::Due { at: iso(due) });
    step.alarm = alarm;
    step
}

struct Rig {
    store: Arc<ChecklistStore>,
    clock: FakeClock,
    sink: TestSink,
    seen: HashSet<String>,
    _dir: tempfile::TempDir,
}

impl Rig {
    /// A store holding Session `s1` with the given steps, and a first pass before any instant so
    /// the Session counts as seen (a Session seen for the first time is silent).
    async fn new(items: Vec<ChecklistItem>, now: i64) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(ChecklistStore::new(dir.path().to_path_buf()));
        let mut rig = Self {
            store,
            clock: FakeClock::at(now),
            sink: TestSink::default(),
            seen: HashSet::new(),
            _dir: dir,
        };
        rig.edit(|file| file.active = Some(checklist(items))).await;
        rig.pass().await;
        rig
    }

    async fn edit(&self, change: impl FnOnce(&mut ChecklistFile) + Send + 'static) {
        let live = self.sink.live("s1").await.unwrap();
        self.store
            .apply(&live, |file| {
                change(file);
                Ok(())
            })
            .await
            .unwrap();
    }

    async fn pass(&mut self) -> Duration {
        pass(&self.store, &self.clock, &self.sink, &mut self.seen).await
    }

    /// Moves the clock to `now`, runs a pass and returns what it raised.
    async fn at(&mut self, now: i64) -> Vec<(String, AlarmKind)> {
        self.clock.set(now);
        self.pass().await;
        self.sink.take()
    }

    async fn timers(&self) -> Vec<TimerEntry> {
        let live = self.sink.live("s1").await.unwrap();
        self.store
            .read(&live, |file| file.timers.clone())
            .await
            .unwrap()
    }
}

fn raised(id: &str, kind: AlarmKind) -> Vec<(String, AlarmKind)> {
    vec![(id.to_string(), kind)]
}

#[tokio::test]
async fn warning_then_due_are_raised_once_each() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;

    assert!(rig.at(DUE - 6 * M).await.is_empty());
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    assert!(rig.at(DUE - 4 * M).await.is_empty());
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
    assert!(rig.at(DUE + M).await.is_empty());
    assert!(rig.at(DUE + 30 * M).await.is_empty());
}

#[tokio::test]
async fn a_warning_of_zero_raises_only_the_due_alarm() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(Some(0)))], DUE - 10 * M).await;

    assert!(rig.at(DUE - M).await.is_empty());
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
}

#[tokio::test]
async fn a_late_wake_raises_the_due_alarm_alone() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;

    assert_eq!(rig.at(DUE + M).await, raised("i1", AlarmKind::Due));
    assert!(rig.at(DUE + 2 * M).await.is_empty());
}

#[tokio::test]
async fn bell_off_and_complete_steps_raise_nothing() {
    let mut silent = due_step("i1", DUE, None);
    silent.alarm = Some(Alarm {
        on: false,
        warn_minutes: None,
    });
    let mut done = due_step("i2", DUE, bell(None));
    done.status = ItemStatus::Complete;
    let mut rig = Rig::new(vec![silent, done, due_step("i3", DUE, None)], DUE - 10 * M).await;

    assert!(rig.at(DUE - 5 * M).await.is_empty());
    assert!(rig.at(DUE).await.is_empty());
    assert!(rig.at(DUE + M).await.is_empty());
}

#[tokio::test]
async fn a_window_alarms_at_its_end_not_at_its_start() {
    let mut step = item("i1");
    step.time_box = Some(TimeBox::Window {
        start: iso(DUE - 60 * M),
        end: iso(DUE),
    });
    step.alarm = bell(Some(5));
    let mut rig = Rig::new(vec![step], DUE - 70 * M).await;

    assert!(rig.at(DUE - 60 * M).await.is_empty());
    assert!(rig.at(DUE - 30 * M).await.is_empty());
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
}

#[tokio::test]
async fn a_duration_counts_down_from_when_the_step_started() {
    let mut step = item("i1");
    step.time_box = Some(TimeBox::Duration { minutes: 30 });
    step.alarm = bell(Some(5));
    let mut rig = Rig::new(vec![step], DUE).await;
    rig.edit(|file| {
        let step = &mut file.active.as_mut().unwrap().items[0];
        step.status = ItemStatus::InProgress;
        step.started_at = Some(iso(DUE));
    })
    .await;

    assert!(rig.at(DUE + 24 * M).await.is_empty());
    assert_eq!(rig.at(DUE + 25 * M).await, raised("i1", AlarmKind::Warning));
    assert_eq!(rig.at(DUE + 30 * M).await, raised("i1", AlarmKind::Due));
}

#[tokio::test]
async fn a_restart_stamps_what_passed_without_an_alarm_and_keeps_a_future_snooze() {
    let mut rig = Rig::new(
        vec![
            due_step("i1", DUE, bell(None)),
            due_step("i2", DUE + 60 * M, bell(None)),
        ],
        DUE - 10 * M,
    )
    .await;
    rig.edit(|file| {
        set_snooze(file, "p1", "i2", Some(DUE + 20 * M));
    })
    .await;

    // The app starts again 10 minutes after i1 was due.
    rig.seen.clear();
    assert!(rig.at(DUE + 10 * M).await.is_empty());

    let timers = rig.timers().await;
    let first = timers.iter().find(|e| e.item_id == "i1").unwrap();
    assert!(first.warned_at.is_some() && first.due_fired_at.is_some());
    let second = timers.iter().find(|e| e.item_id == "i2").unwrap();
    assert_eq!(second.snoozed_until, Some(iso(DUE + 20 * M)));
    assert!(rig.at(DUE + 11 * M).await.is_empty());
    assert_eq!(rig.at(DUE + 20 * M).await, raised("i2", AlarmKind::Warning));
}

#[tokio::test]
async fn a_snooze_sounds_at_its_saved_time_once() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    rig.edit(|file| {
        snooze_step(file, "p1", "i1", 2, DUE - 5 * M).unwrap();
    })
    .await;

    assert!(rig.at(DUE - 4 * M).await.is_empty());
    assert_eq!(rig.at(DUE - 3 * M).await, raised("i1", AlarmKind::Warning));
    assert!(rig.at(DUE - 2 * M).await.is_empty());
    assert!(rig.timers().await[0].snoozed_until.is_none());
}

#[tokio::test]
async fn a_snooze_capped_at_the_due_instant_raises_one_due_alarm() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    rig.edit(|file| {
        snooze_step(file, "p1", "i1", 15, DUE - 5 * M).unwrap();
    })
    .await;

    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
    assert!(rig.at(DUE + M).await.is_empty());
}

#[tokio::test]
async fn a_snooze_after_the_due_alarm_sounds_the_due_alarm_again() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
    rig.edit(|file| {
        snooze_step(file, "p1", "i1", 5, DUE).unwrap();
    })
    .await;

    assert_eq!(rig.at(DUE + 5 * M).await, raised("i1", AlarmKind::Due));
    assert!(rig.at(DUE + 6 * M).await.is_empty());
}

#[tokio::test]
async fn a_clock_moved_back_arms_the_alarms_again() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));

    assert!(rig.at(DUE - 60 * M).await.is_empty());
    assert_eq!(rig.at(DUE - 5 * M).await, raised("i1", AlarmKind::Warning));
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
}

#[tokio::test]
async fn a_small_clock_step_back_does_not_repeat_an_alarm() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE + 2_000).await, raised("i1", AlarmKind::Due));

    assert!(rig.at(DUE + 1_000).await.is_empty());
}

#[tokio::test]
async fn an_edit_to_a_later_due_time_arms_the_alarms_again() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    assert_eq!(rig.at(DUE).await, raised("i1", AlarmKind::Due));
    rig.edit(|file| {
        file.active.as_mut().unwrap().items[0].time_box = Some(TimeBox::Due {
            at: iso(DUE + 30 * M),
        });
    })
    .await;

    assert!(rig.at(DUE + 10 * M).await.is_empty());
    assert_eq!(rig.at(DUE + 25 * M).await, raised("i1", AlarmKind::Warning));
    assert_eq!(rig.at(DUE + 30 * M).await, raised("i1", AlarmKind::Due));
}

#[tokio::test]
async fn the_pass_sleeps_until_the_next_instant_and_no_longer_than_a_minute() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(Some(0)))], DUE - 10 * M).await;

    assert_eq!(rig.pass().await, Duration::from_millis(60_000));
    rig.clock.set(DUE - 20_000);
    assert_eq!(rig.pass().await, Duration::from_millis(20_000));
    rig.clock.set(DUE + M);
    assert_eq!(rig.pass().await, Duration::from_millis(60_000));
}

#[tokio::test]
async fn a_tombstoned_session_is_skipped() {
    let mut rig = Rig::new(vec![due_step("i1", DUE, bell(None))], DUE - 10 * M).await;
    rig.store.discard("s1").await.unwrap();

    assert!(rig.at(DUE).await.is_empty());
}
