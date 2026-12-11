use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

use tokio::task::JoinSet;

use super::*;
use crate::checklist::alarms::{pass, Clock, RaisedAlarm};
use crate::checklist::auto_run::AutoRunState;
use crate::checklist::model::{AutoRun, AutoRunWhen, Checklist, ChecklistItem, TimeBox};
use crate::checklist::run_sink::{RunOutcome, RunSink};
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, item};
use crate::checklist::time_box::iso;

const M: i64 = 60_000;
const DUE: i64 = 1_000 * M;

struct FixedClock(i64);

impl Clock for FixedClock {
    fn now_ms(&self) -> i64 {
        self.0
    }
}

#[derive(Default)]
struct Sink {
    archived: HashSet<String>,
    runs: Mutex<Vec<String>>,
    announced: Mutex<Vec<Vec<(String, AutoRunState)>>>,
}

impl AlarmSink for Sink {
    async fn live(&self, id: &str) -> Option<LiveSession> {
        if self.archived.contains(id) {
            return None;
        }
        LiveSession::check(id, |_| true, |_| false).ok()
    }
    fn raise(&self, _alarm: RaisedAlarm) {}
    async fn runs_changed(
        &self,
        _session_id: &str,
        _checklist: Checklist,
        runs: Vec<(String, AutoRunState)>,
    ) {
        self.announced.lock().unwrap().push(runs);
    }
}

impl RunSink for Sink {
    async fn run(&self, _session: &str, _checklist: &str, item_id: &str, _rev: u64) -> RunOutcome {
        self.runs.lock().unwrap().push(item_id.to_string());
        RunOutcome::Sent
    }
}

/// A step that runs at `DUE`.
fn armed(id: &str) -> ChecklistItem {
    let mut step = item(id);
    step.time_box = Some(TimeBox::Due {
        at: iso(DUE + 60 * M),
    });
    step.auto_run = Some(AutoRun {
        when: AutoRunWhen::At,
        at: Some(iso(DUE)),
    });
    step
}

/// Writes a Session's file through a store of its own, so the store under test starts unloaded.
async fn write_file(writer: &ChecklistStore, id: &str, items: Vec<ChecklistItem>) {
    let live = LiveSession::check(id, |_| true, |_| false).unwrap();
    writer
        .apply(&live, |file| {
            file.active = Some(checklist(items));
            Ok(())
        })
        .await
        .unwrap();
}

fn fresh(dir: &Path) -> Arc<ChecklistStore> {
    Arc::new(ChecklistStore::new(dir.to_path_buf()))
}

fn ids(names: &[&str]) -> Vec<String> {
    names.iter().map(ToString::to_string).collect()
}

#[tokio::test]
async fn an_armed_file_is_kept_and_the_first_pass_marks_its_past_instant_missed() {
    let dir = tempfile::tempdir().unwrap();
    write_file(&fresh(dir.path()), "s1", vec![armed("i1")]).await;
    let store = fresh(dir.path());
    let sink = Sink::default();

    assert_eq!(scan(&store, &sink, ids(&["s1"])).await, 1);
    assert_eq!(store.loaded_ids().await, ids(&["s1"]));

    let sink = Arc::new(sink);
    let (mut seen, mut sends) = (HashSet::new(), JoinSet::new());
    pass(
        &store,
        &FixedClock(DUE + 10_000),
        &sink,
        &mut seen,
        &mut sends,
    )
    .await;
    while sends.join_next().await.is_some() {}
    assert!(sink.runs.lock().unwrap().is_empty());
    assert_eq!(
        *sink.announced.lock().unwrap(),
        vec![vec![("i1".to_string(), AutoRunState::Missed)]]
    );
}

#[tokio::test]
async fn a_file_with_no_auto_run_is_released() {
    let dir = tempfile::tempdir().unwrap();
    let writer = fresh(dir.path());
    write_file(&writer, "plain", vec![item("i1")]).await;
    let store = fresh(dir.path());

    assert_eq!(scan(&store, &Sink::default(), ids(&["plain"])).await, 0);
    assert!(store.loaded_ids().await.is_empty());
}

#[tokio::test]
async fn a_file_already_in_memory_is_not_released() {
    let dir = tempfile::tempdir().unwrap();
    let store = fresh(dir.path());
    write_file(&store, "open", vec![item("i1")]).await;

    assert_eq!(scan(&store, &Sink::default(), ids(&["open"])).await, 0);
    assert_eq!(store.loaded_ids().await, ids(&["open"]));
}

#[tokio::test]
async fn an_archived_session_is_skipped() {
    let dir = tempfile::tempdir().unwrap();
    write_file(&fresh(dir.path()), "old", vec![armed("i1")]).await;
    let store = fresh(dir.path());
    let sink = Sink {
        archived: HashSet::from(["old".to_string()]),
        ..Sink::default()
    };

    assert_eq!(scan(&store, &sink, ids(&["old"])).await, 0);
    assert!(store.loaded_ids().await.is_empty());
}

#[tokio::test]
async fn a_corrupt_or_newer_file_is_skipped_and_the_scan_continues() {
    let dir = tempfile::tempdir().unwrap();
    write_file(&fresh(dir.path()), "good", vec![armed("i1")]).await;
    std::fs::write(dir.path().join("bad.json"), b"{ not json").unwrap();
    let newer = br#"{"version": 99, "somethingNew": true}"#;
    std::fs::write(dir.path().join("new.json"), newer).unwrap();
    let store = fresh(dir.path());

    let kept = scan(&store, &Sink::default(), ids(&["bad", "new", "good"])).await;

    assert_eq!(kept, 1);
    assert_eq!(store.loaded_ids().await, ids(&["good"]));
    assert_eq!(std::fs::read(dir.path().join("new.json")).unwrap(), newer);
}

#[tokio::test]
async fn two_hundred_files_scan_and_only_the_armed_ones_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let writer = fresh(dir.path());
    let mut all = Vec::new();
    for n in 0..200 {
        let id = format!("s{n}");
        let items = if n % 4 == 0 {
            vec![armed("i1")]
        } else {
            vec![item("i1")]
        };
        write_file(&writer, &id, items).await;
        all.push(id);
    }
    let store = fresh(dir.path());

    let kept = scan(&store, &Sink::default(), all).await;

    assert_eq!(kept, 50);
    assert_eq!(store.loaded_ids().await.len(), 50);
}
