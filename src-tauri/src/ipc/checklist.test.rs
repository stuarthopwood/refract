use std::sync::Mutex;

use super::*;
use crate::checklist::model::Actor;
use crate::checklist::test_support::{checklist, item};

struct FakeHost {
    store: Arc<ChecklistStore>,
    dir: tempfile::TempDir,
    live: bool,
    entered: tokio::sync::Notify,
    emitted: Arc<tokio::sync::Notify>,
    /// `(payload, whether the Session's file was on disk when the event was emitted)`.
    emits: Arc<Mutex<Vec<(Value, bool)>>>,
    /// The Director's home and every Session sharing its list; `None` keeps each Session's own.
    tree: Option<(String, Vec<String>)>,
}

impl Host for FakeHost {
    fn store(&self) -> &Arc<ChecklistStore> {
        &self.store
    }
    async fn is_live(&self, _id: &str) -> bool {
        self.entered.notify_one();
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
        let (emits, emitted) = (Arc::clone(&self.emits), Arc::clone(&self.emitted));
        let path = self.dir.path().join("s1.json");
        move |payload| {
            let written = std::fs::read_to_string(&path).is_ok_and(|t| t.contains("\"complete\""));
            emits.lock().unwrap().push((payload, written));
            emitted.notify_one();
        }
    }
}

fn host(live: bool) -> FakeHost {
    let dir = tempfile::tempdir().unwrap();
    FakeHost {
        store: Arc::new(ChecklistStore::new(dir.path().to_path_buf())),
        dir,
        live,
        entered: tokio::sync::Notify::new(),
        emitted: Arc::new(tokio::sync::Notify::new()),
        emits: Arc::new(Mutex::new(Vec::new())),
        tree: None,
    }
}

async fn seed(host: &FakeHost) {
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&live, |file| {
            file.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();
}

fn tick() -> Value {
    json!({ "op": "setStatus", "id": "i1", "status": "complete" })
}

#[tokio::test]
async fn get_returns_flag_with_null_checklist() {
    let host = host(true);

    let got = get_with(&host, "s1").await.unwrap();
    assert_eq!(got, json!({ "checklist": null, "toolUnavailable": false }));

    host.store.set_tool_unavailable("s1");
    let flagged = get_with(&host, "s1").await.unwrap();
    assert_eq!(
        flagged,
        json!({ "checklist": null, "toolUnavailable": true })
    );
}

#[tokio::test]
async fn get_returns_flag_with_checklist() {
    let host = host(true);
    seed(&host).await;

    let got = get_with(&host, "s1").await.unwrap();

    assert_eq!(got["checklist"]["id"], json!("p1"));
    assert_eq!(got["toolUnavailable"], json!(false));
    host.store.set_tool_unavailable("s1");
    assert_eq!(
        get_with(&host, "s1").await.unwrap()["toolUnavailable"],
        json!(true)
    );
}

#[tokio::test]
async fn mutate_ticks_and_emits_by_developer() {
    let host = host(true);
    seed(&host).await;
    let out = mutate_with(&host, "s1", "p1", 1, None, &tick())
        .await
        .unwrap();
    assert_eq!(out["items"][0]["status"], json!("complete"));
    assert_eq!(out["items"][0]["completedBy"], json!("developer"));
    let emits = host.emits.lock().unwrap();
    assert_eq!(emits.len(), 1);
    let (payload, written) = &emits[0];
    assert!(written);
    assert_eq!(payload["by"], json!("developer"));
    assert_eq!(payload["checklist"], out);
    assert!(payload.get("opened").is_none());
}

#[tokio::test]
async fn mutate_item_changed_returns_current_checklist() {
    let host = host(true);
    seed(&host).await;
    let out = mutate_with(&host, "s1", "p1", 0, None, &tick())
        .await
        .unwrap();
    assert_eq!(out["error"]["code"], json!("item_changed"));
    assert_eq!(out["checklist"]["items"][0]["status"], json!("upcoming"));
    assert_eq!(
        out["checklist"]["items"][0]["updatedBy"],
        json!(Actor::Agent)
    );
    assert!(host.emits.lock().unwrap().is_empty());
}

fn director_tree() -> Option<(String, Vec<String>)> {
    Some(("s1".into(), vec!["s1".into(), "m1".into()]))
}

#[tokio::test]
async fn a_managers_panel_reads_and_writes_the_home_list_and_every_member_hears_it() {
    let mut host = host(true);
    host.tree = director_tree();
    seed(&host).await;

    let got = get_with(&host, "m1").await.unwrap();
    assert_eq!(got["checklist"]["id"], json!("p1"));
    let out = mutate_with(&host, "m1", "p1", 1, None, &tick())
        .await
        .unwrap();

    assert_eq!(out["items"][0]["status"], json!("complete"));
    let emits = host.emits.lock().unwrap();
    let heard: Vec<_> = emits.iter().map(|(p, _)| p["sessionId"].clone()).collect();
    assert_eq!(heard, [json!("s1"), json!("m1")]);
    assert!(emits.iter().all(|(p, _)| p["checklist"] == out));
    assert!(!host.dir.path().join("m1.json").exists());
}

#[tokio::test]
async fn outside_a_director_tree_a_session_keeps_its_own_list() {
    let host = host(true);
    seed(&host).await;

    let got = get_with(&host, "m1").await.unwrap();

    assert_eq!(got["checklist"], Value::Null);
}

#[tokio::test]
async fn unknown_session_not_found() {
    let host = host(false);
    let got = get_with(&host, "s1").await.unwrap_err();
    let mutated = mutate_with(&host, "s1", "p1", 1, None, &tick())
        .await
        .unwrap_err();
    assert_eq!((got.code, mutated.code), ("not-found", "not-found"));
    assert!(!host.dir.path().join("s1.json").exists());
    assert!(host.emits.lock().unwrap().is_empty());
}

#[tokio::test]
async fn mutate_accepts_request_id() {
    let host = host(true);
    seed(&host).await;
    let id = Some("r1".to_string());
    let first = mutate_with(&host, "s1", "p1", 1, id.clone(), &tick())
        .await
        .unwrap();
    let again = mutate_with(&host, "s1", "p1", 1, id, &tick())
        .await
        .unwrap();
    assert_eq!(
        (first["rev"].clone(), again["rev"].clone()),
        (json!(2), json!(2))
    );
    assert_eq!(host.emits.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn dropped_mutate_still_emits_after_its_write_lands() {
    let host = Arc::new(host(true));
    seed(&host).await;
    let task = {
        let host = Arc::clone(&host);
        tokio::spawn(async move { mutate_with(&*host, "s1", "p1", 1, None, &tick()).await })
    };
    host.entered.notified().await;
    task.abort();

    tokio::time::timeout(std::time::Duration::from_secs(10), host.emitted.notified())
        .await
        .expect("the dropped call's write was announced");
    let emits = host.emits.lock().unwrap();
    assert_eq!(emits.len(), 1);
    assert!(emits[0].1, "the file was on disk before the event");
}

#[tokio::test]
async fn mutate_refuses_an_empty_or_oversized_request_id() {
    let host = host(true);
    seed(&host).await;
    for bad in [String::new(), "x".repeat(65)] {
        let out = mutate_with(&host, "s1", "p1", 1, Some(bad), &tick())
            .await
            .unwrap();
        assert!(out["error"].is_object(), "{out}");
        assert_eq!(out["checklist"]["items"][0]["status"], json!("upcoming"));
    }
    assert!(host.emits.lock().unwrap().is_empty());
}

#[tokio::test]
async fn clear_resolved_runs_after_each_op_kind() {
    use crate::checklist::model::{ItemStatus, PendingComplete};
    let host = host(true);
    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    host.store
        .apply(&live, |file| {
            let mut it = item("i1");
            it.status = ItemStatus::InProgress;
            file.active = Some(checklist(vec![it]));
            file.pending_complete.push(PendingComplete {
                checklist_id: "p1".into(),
                item_id: "i1".into(),
                turn_marker: 1,
                started: false,
                session_id: "s1".into(),
            });
            Ok(())
        })
        .await
        .unwrap();

    mutate_with(&host, "s1", "p1", 1, None, &tick())
        .await
        .unwrap();

    let left = host
        .store
        .read(&live, |file| file.pending_complete.len())
        .await
        .unwrap();
    assert_eq!(left, 0);
}
