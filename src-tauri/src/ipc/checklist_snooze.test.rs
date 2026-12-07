use std::sync::{Arc, Mutex};

use super::*;
use crate::checklist::model::TimeBox;
use crate::checklist::store::{ChecklistStore, LiveSession};
use crate::checklist::test_support::{checklist, item};

struct FakeHost {
    store: Arc<ChecklistStore>,
    _dir: tempfile::TempDir,
    live: bool,
    emits: Arc<Mutex<Vec<Value>>>,
    /// The Director's home and every Session sharing its list; `None` keeps each Session's own.
    tree: Option<(String, Vec<String>)>,
}

impl Host for FakeHost {
    fn store(&self) -> &Arc<ChecklistStore> {
        &self.store
    }
    async fn is_live(&self, _id: &str) -> bool {
        self.live
    }
    fn is_deleting(&self, _id: &str) -> bool {
        false
    }
    async fn home_of(&self, id: &str) -> String {
        self.tree
            .as_ref()
            .map_or_else(|| id.to_string(), |(home, _)| home.clone())
    }
    async fn audience(&self, owner: &str) -> Vec<String> {
        self.tree
            .as_ref()
            .map_or_else(|| vec![owner.to_string()], |(_, members)| members.clone())
    }
    fn emitter(&self) -> impl Fn(Value) + Send + 'static + use<> {
        let emits = Arc::clone(&self.emits);
        move |payload| emits.lock().unwrap().push(payload)
    }
}

async fn host(live: bool) -> FakeHost {
    let dir = tempfile::tempdir().unwrap();
    let host = FakeHost {
        store: Arc::new(ChecklistStore::new(dir.path().to_path_buf())),
        _dir: dir,
        live,
        emits: Arc::new(Mutex::new(Vec::new())),
        tree: None,
    };
    let session = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&session, |file| {
            file.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();
    host
}

#[tokio::test]
async fn a_snooze_answers_the_instant_it_will_sound() {
    let host = host(true).await;

    let answer = snooze_with(&host, "s1", "p1", "i1", 5, 60_000)
        .await
        .unwrap();

    assert_eq!(answer["snoozedUntil"], iso(360_000));
    assert_eq!(host.emits.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_managers_snooze_lands_in_the_home_list_and_every_member_hears_it() {
    let mut host = host(true).await;
    host.tree = Some(("s1".into(), vec!["s1".into(), "m1".into()]));

    snooze_with(&host, "m1", "p1", "i1", 5, 60_000)
        .await
        .unwrap();

    let emits = host.emits.lock().unwrap();
    let heard: Vec<_> = emits.iter().map(|p| p["sessionId"].clone()).collect();
    assert_eq!(heard, [json!("s1"), json!("m1")]);
}

#[tokio::test]
async fn only_five_and_fifteen_minutes_are_accepted() {
    let host = host(true).await;

    let err = snooze_with(&host, "s1", "p1", "i1", 10, 0)
        .await
        .unwrap_err();

    assert_eq!(err.code, "invalid-argument");
    assert!(host.emits.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_unknown_item_and_a_session_that_is_not_live_are_errors() {
    let live = host(true).await;
    let gone = host(false).await;

    let unknown = snooze_with(&live, "s1", "p1", "nope", 5, 0)
        .await
        .unwrap_err();
    let not_live = snooze_with(&gone, "s1", "p1", "i1", 5, 0)
        .await
        .unwrap_err();

    assert_eq!(unknown.code, "unknown_item");
    assert_eq!(not_live.code, "not-found");
}

#[tokio::test]
async fn a_snooze_before_the_due_instant_is_capped_at_it() {
    let host = host(true).await;
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&live, |file| {
            file.active.as_mut().unwrap().items[0].time_box = Some(TimeBox::Due {
                at: iso(1_000 * 60_000),
            });
            Ok(())
        })
        .await
        .unwrap();

    let answer = snooze_with(&host, "s1", "p1", "i1", 15, 990 * 60_000)
        .await
        .unwrap();

    assert_eq!(answer["snoozedUntil"], iso(1_000 * 60_000));
}
