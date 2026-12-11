// A scheduled send is never cancelled: a slow one holds only its own Session's task, and a pass
// that runs while it is out sends nothing.

use std::collections::HashMap;
use tokio::sync::Semaphore;

use super::*;

/// Answers `Sent`; a Session with a gate waits for a permit first.
#[derive(Default)]
struct GateSink {
    gates: Mutex<HashMap<String, Arc<Semaphore>>>,
    calls: Mutex<Vec<String>>,
    announced: Mutex<Vec<String>>,
    panics: Mutex<Vec<String>>,
}

impl GateSink {
    fn hold(&self, session: &str) {
        let gate = Arc::new(Semaphore::new(0));
        self.gates.lock().unwrap().insert(session.into(), gate);
    }

    fn release(&self, session: &str, sends: usize) {
        self.gates.lock().unwrap()[session].add_permits(sends);
    }

    fn calls(&self) -> Vec<String> {
        let mut calls = self.calls.lock().unwrap().clone();
        calls.sort();
        calls
    }

    /// The next send of this step panics; later ones answer.
    fn panic_once_on(&self, item: &str) {
        self.panics.lock().unwrap().push(item.to_string());
    }
}

impl AlarmSink for GateSink {
    async fn live(&self, id: &str) -> Option<LiveSession> {
        LiveSession::check(id, |_| true, |_| false).ok()
    }
    fn raise(&self, _alarm: RaisedAlarm) {}
    async fn runs_changed(&self, id: &str, _list: Checklist, _runs: Vec<(String, AutoRunState)>) {
        self.announced.lock().unwrap().push(id.to_string());
    }
}

impl RunSink for GateSink {
    async fn run(&self, session: &str, _checklist: &str, item_id: &str, _rev: u64) -> RunOutcome {
        self.calls
            .lock()
            .unwrap()
            .push(format!("{session}/{item_id}"));
        let gate = self.gates.lock().unwrap().get(session).cloned();
        if let Some(gate) = gate {
            gate.acquire().await.unwrap().forget();
        }
        if self.panics.lock().unwrap().iter().any(|id| id == item_id) {
            self.panics.lock().unwrap().retain(|id| id != item_id);
            panic!("the sink panicked on {item_id}");
        }
        RunOutcome::Sent
    }
}

struct Gated {
    store: Arc<ChecklistStore>,
    clock: FakeClock,
    sink: Arc<GateSink>,
    seen: HashSet<String>,
    sends: JoinSet<()>,
    _dir: tempfile::TempDir,
}

impl Gated {
    /// Each Session holds the given steps and has been seen once before `DUE`, so its runs are on time.
    async fn new(sessions: Vec<(&str, Vec<ChecklistItem>)>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let mut rig = Self {
            store: Arc::new(ChecklistStore::new(dir.path().to_path_buf())),
            clock: FakeClock::at(DUE - 10 * M),
            sink: Arc::new(GateSink::default()),
            seen: HashSet::new(),
            sends: JoinSet::new(),
            _dir: dir,
        };
        for (id, items) in sessions {
            let live = rig.sink.live(id).await.unwrap();
            let apply = |file: &mut ChecklistFile| {
                file.active = Some(checklist(items));
                Ok(())
            };
            rig.store.apply(&live, apply).await.unwrap();
        }
        rig.pass(DUE - 10 * M).await;
        rig
    }

    /// A pass that does not wait for the sends it starts.
    async fn pass(&mut self, now: i64) {
        self.clock.set(now);
        let (store, sink) = (&self.store, &self.sink);
        pass(store, &self.clock, sink, &mut self.seen, &mut self.sends).await;
    }

    async fn drain(&mut self) {
        while self.sends.join_next().await.is_some() {}
    }

    async fn fired(&self, session: &str, item: &str) -> Option<String> {
        let live = self.sink.live(session).await.unwrap();
        let read = |file: &ChecklistFile| {
            let entry = find_entry(file, "p1", item);
            entry.and_then(|e| e.run_fired_at.clone())
        };
        self.store.read(&live, read).await.unwrap()
    }

    async fn wait_fired(&self, session: &str, item: &str) {
        let stamped = async {
            while self.fired(session, item).await.is_none() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        let waited = tokio::time::timeout(Duration::from_secs(5), stamped).await;
        waited.unwrap_or_else(|_| panic!("{session}/{item} was never stamped"));
    }
}

#[tokio::test]
async fn a_send_that_waits_does_not_stop_another_sessions_run_in_the_same_pass() {
    let mut rig = Gated::new(vec![
        ("s1", vec![at_step("i1", DUE)]),
        ("s2", vec![at_step("i1", DUE)]),
    ])
    .await;
    rig.sink.hold("s1");

    rig.pass(DUE).await;
    rig.wait_fired("s2", "i1").await;

    assert_eq!(rig.sink.calls(), ["s1/i1", "s2/i1"]);
    assert_eq!(rig.fired("s1", "i1").await, None);
}

#[tokio::test]
async fn a_pass_while_a_send_is_out_sends_nothing_and_the_outcome_is_stamped_once() {
    let mut rig = Gated::new(vec![
        ("s1", vec![at_step("i1", DUE)]),
        ("s2", vec![at_step("i1", DUE)]),
    ])
    .await;
    rig.sink.hold("s1");
    rig.pass(DUE).await;
    rig.wait_fired("s2", "i1").await;

    rig.pass(DUE + 1_000).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert_eq!(rig.sink.calls(), ["s1/i1", "s2/i1"]);

    rig.sink.release("s1", 1);
    rig.drain().await;
    rig.pass(DUE + 2_000).await;
    rig.drain().await;

    assert_eq!(rig.sink.calls(), ["s1/i1", "s2/i1"]);
    assert_eq!(rig.fired("s1", "i1").await, Some(iso(DUE)));
    assert_eq!(*rig.sink.announced.lock().unwrap(), ["s2", "s1"]);
}

#[tokio::test]
async fn one_sessions_steps_go_out_in_order_and_one_at_a_time() {
    let mut rig = Gated::new(vec![("s1", vec![at_step("i1", DUE), at_step("i2", DUE)])]).await;
    rig.sink.hold("s1");

    rig.pass(DUE).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert_eq!(rig.sink.calls(), ["s1/i1"]);

    rig.sink.release("s1", 2);
    rig.drain().await;

    assert_eq!(*rig.sink.calls.lock().unwrap(), ["s1/i1", "s1/i2"]);
    assert_eq!(rig.fired("s1", "i2").await, Some(iso(DUE)));
}

#[tokio::test]
async fn a_send_that_panics_frees_its_claim_so_the_next_pass_sends_the_sessions_later_step() {
    let mut rig = Gated::new(vec![("s1", vec![at_step("i1", DUE), at_step("i2", DUE)])]).await;
    rig.sink.panic_once_on("i1");

    rig.pass(DUE).await;
    rig.drain().await;
    assert_eq!(rig.fired("s1", "i2").await, None);

    rig.pass(DUE + 1_000).await;
    rig.drain().await;

    assert_eq!(rig.sink.calls(), ["s1/i1", "s1/i1", "s1/i2"]);
    assert_eq!(rig.fired("s1", "i2").await, Some(iso(DUE + 1_000)));
}

#[tokio::test]
async fn a_step_held_behind_a_blocked_send_is_sent_not_missed_after_the_claim_frees() {
    let held_at = DUE + 30_000;
    let mut rig = Gated::new(vec![(
        "s1",
        vec![at_step("i1", DUE), at_step("i2", held_at)],
    )])
    .await;
    rig.sink.hold("s1");
    rig.pass(DUE).await;
    rig.pass(held_at).await;
    // The clock passes the 120 s rule for i2 while i1's send is still out.
    rig.pass(held_at + AUTO_RUN_LATE_MS + 10_000).await;
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert_eq!(rig.sink.calls(), ["s1/i1"]);

    rig.sink.release("s1", 2);
    rig.drain().await;
    rig.pass(held_at + AUTO_RUN_LATE_MS + 10_000).await;
    rig.drain().await;

    assert_eq!(rig.sink.calls(), ["s1/i1", "s1/i2"]);
    let sent_at = held_at + AUTO_RUN_LATE_MS + 10_000;
    assert_eq!(rig.fired("s1", "i2").await, Some(iso(sent_at)));
}

#[tokio::test]
async fn a_step_already_late_when_first_seen_behind_a_send_is_still_missed() {
    let mut rig = Gated::new(vec![(
        "s1",
        vec![at_step("i1", DUE), at_step("i2", DUE + 1_000)],
    )])
    .await;
    rig.sink.hold("s1");
    rig.pass(DUE).await;
    rig.pass(DUE + 1_000 + AUTO_RUN_LATE_MS + 10_000).await;

    rig.sink.release("s1", 2);
    rig.drain().await;
    rig.pass(DUE + 1_000 + AUTO_RUN_LATE_MS + 10_000).await;
    rig.drain().await;

    assert_eq!(rig.sink.calls(), ["s1/i1"]);
    assert_eq!(rig.fired("s1", "i2").await, None);
}
