// The checklist tool as a Director, a Manager or staff member of a tree sees it: one shared list at
// the home Session, assignees, and one announcement per member.

use super::*;

/// A fake for `caller` that shares `base`'s store, so several Sessions work the same files.
fn member(base: &FakeHost, caller: &str, role: Option<Role>) -> FakeHost {
    FakeHost {
        caller: caller.into(),
        store: Arc::clone(&base.store),
        dir: tempfile::tempdir().unwrap(),
        approve: true,
        asks: AtomicUsize::new(0),
        must_asks: Mutex::new(Vec::new()),
        entered: Notify::new(),
        checks: AtomicUsize::new(0),
        emitted: Arc::new(Notify::new()),
        emits: Arc::new(Mutex::new(Vec::new())),
        tree: role.map(|role| TreeCaller {
            home_id: "s1".into(),
            role,
        }),
        children: vec!["m1".into()],
        audience: role.map(|_| vec!["s1".into(), "m1".into(), "m2".into()]),
    }
}

/// A Director `s1` whose list has `i1` assigned to Manager `m1` and `i2` left with the Director.
async fn assigned_tree() -> (Arc<FakeHost>, FakeHost) {
    let base = host(true);
    let director = member(&base, "s1", Some(Role::Director));
    let created = call(&director, many_items_args(2)).await;
    let assign = json!({
        "action": "update", "baseRev": created["seenRev"],
        "ops": [{ "op": "assign", "id": "i1", "assignee": "m1" }],
    });
    let assigned = call(&director, assign).await;
    assert!(assigned["error"].is_null(), "{assigned}");
    (base, director)
}

async fn rev_of_home(host: &FakeHost) -> u64 {
    let got = call(host, json!({ "action": "get" })).await;
    got["rev"].as_u64().unwrap()
}

#[tokio::test]
async fn director_assigns_a_step_to_a_live_child_in_the_shared_list() {
    let (_base, director) = assigned_tree().await;

    let live = LiveSession::check("s1", |_| true, |_| false).unwrap();
    let assignee = director
        .store
        .read(&live, |file| {
            file.active.as_ref().unwrap().items[0].assignee.clone()
        })
        .await
        .unwrap();
    assert_eq!(assignee.as_deref(), Some("m1"));

    let stranger = json!({
        "action": "update", "baseRev": 2,
        "ops": [{ "op": "assign", "id": "i2", "assignee": "nobody" }],
    });
    let refused = call(&director, stranger).await;
    assert_eq!(refused["error"]["code"], json!("invalid_assignee"));
}

fn create_assigned(assignee: &str) -> Value {
    json!({
        "action": "create", "requestId": "r-assigned", "title": "Plan",
        "items": [{ "text": "first", "assignee": assignee }],
    })
}

#[tokio::test]
async fn director_create_assigns_to_a_live_child_and_refuses_a_stranger() {
    let base = host(true);
    let director = member(&base, "s1", Some(Role::Director));

    let refused = call(&director, create_assigned("nobody")).await;
    assert_eq!(
        refused["error"]["code"],
        json!("invalid_assignee"),
        "{refused}"
    );
    assert!(
        !base.file_of("s1").exists(),
        "a refused create writes nothing"
    );

    let created = call(&director, create_assigned("m1")).await;
    assert!(created["error"].is_null(), "{created}");
    let got = call(&director, json!({ "action": "get" })).await;
    assert_eq!(got["items"][0]["assignee"], json!("m1"), "{got}");
}

#[tokio::test]
async fn a_session_outside_a_director_tree_cannot_assign_on_create_or_add() {
    let host = host(true);

    let refused = call(&host, create_assigned("m1")).await;
    assert_eq!(
        refused["error"]["code"],
        json!("invalid_assignee"),
        "{refused}"
    );

    let created = call(&host, create_args("r1", false)).await;
    let add = json!({
        "action": "update", "baseRev": created["seenRev"], "requestId": "r2",
        "ops": [{ "op": "add", "item": { "text": "third", "assignee": "m1" } }],
    });
    let refused = call(&host, add).await;
    assert_eq!(
        refused["error"]["code"],
        json!("invalid_assignee"),
        "{refused}"
    );
}

#[tokio::test]
async fn a_session_outside_a_director_tree_cannot_assign_a_step_but_may_clear_one() {
    let host = host(true);
    let created = call(&host, create_args("r1", false)).await;

    let assign = json!({
        "action": "update", "baseRev": created["seenRev"],
        "ops": [{ "op": "assign", "id": "i1", "assignee": "m1" }],
    });
    let refused = call(&host, assign).await;
    assert_eq!(
        refused["error"]["code"],
        json!("invalid_assignee"),
        "{refused}"
    );

    let clear = json!({
        "action": "update", "baseRev": created["seenRev"],
        "ops": [{ "op": "assign", "id": "i1", "assignee": null }],
    });
    let cleared = call(&host, clear).await;
    assert!(cleared["error"].is_null(), "{cleared}");
}

#[tokio::test]
async fn manager_changes_its_own_step_in_the_home_list() {
    let (base, _director) = assigned_tree().await;
    let manager = member(&base, "m1", Some(Role::Manager));
    let seen = call(&manager, json!({ "action": "get" })).await["seenRev"].clone();
    let own = json!({
        "action": "update", "baseRev": seen,
        "ops": [{ "op": "setStatus", "id": "i1", "status": "complete" }],
    });

    let updated = call(&manager, own).await;

    assert!(updated["error"].is_null(), "{updated}");
    assert_eq!(updated["rev"], json!(3));
    assert!(
        !base.file_of("m1").exists(),
        "a tree caller never gets a list of its own"
    );
}

#[tokio::test]
async fn one_tree_write_announces_one_payload_per_member_at_one_rev() {
    let (base, _director) = assigned_tree().await;
    let manager = member(&base, "m1", Some(Role::Manager));
    let seen = call(&manager, json!({ "action": "get" })).await["seenRev"].clone();
    let own = json!({
        "action": "update", "baseRev": seen,
        "ops": [{ "op": "setStatus", "id": "i1", "status": "complete" }],
    });

    call(&manager, own).await;

    let emits = manager.emits.lock().unwrap();
    let sessions: Vec<_> = emits.iter().map(|(p, _)| p["sessionId"].clone()).collect();
    assert_eq!(sessions, ["s1", "m1", "m2"]);
    assert!(emits.iter().all(|(p, _)| p["checklist"]["rev"] == json!(3)));
    assert!(emits.iter().all(|(p, _)| p["by"] == json!("agent")));
}

#[tokio::test]
async fn manager_update_on_a_step_it_does_not_own_is_refused_and_applies_nothing() {
    let (base, director) = assigned_tree().await;
    let manager = member(&base, "m1", Some(Role::Manager));
    let mixed = json!({
        "action": "update", "baseRev": 2,
        "ops": [
            { "op": "setStatus", "id": "i1", "status": "complete" },
            { "op": "setStatus", "id": "i2", "status": "complete" },
        ],
    });

    let refused = call(&manager, mixed).await;

    assert_eq!(refused["error"]["code"], json!("not_assignee"), "{refused}");
    assert_eq!(rev_of_home(&director).await, 2);
}

#[tokio::test]
async fn manager_create_is_refused_before_any_card_or_write() {
    let (base, director) = assigned_tree().await;
    let manager = member(&base, "m1", Some(Role::Manager));

    let fresh = call(&manager, create_args("r9", false)).await;
    let replace = call(&manager, create_args("r10", true)).await;

    for refused in [&fresh, &replace] {
        assert_eq!(
            refused["error"]["code"],
            json!("read_only_role"),
            "{refused}"
        );
    }
    assert_eq!(manager.asks.load(Ordering::SeqCst), 0);
    assert_eq!(rev_of_home(&director).await, 2);
}

#[tokio::test]
async fn staff_member_reads_the_home_list_but_cannot_change_it() {
    let (base, director) = assigned_tree().await;
    let staff = member(&base, "w1", Some(Role::ReadOnly));

    let got = call(&staff, json!({ "action": "get" })).await;
    let update = json!({
        "action": "update", "baseRev": got["seenRev"],
        "ops": [{ "op": "setStatus", "id": "i2", "status": "complete" }],
    });
    let refused = call(&staff, update).await;
    let create = call(&staff, create_args("r9", false)).await;

    assert_eq!(got["itemCount"], json!(2), "{got}");
    assert_eq!(
        refused["error"]["code"],
        json!("read_only_role"),
        "{refused}"
    );
    assert_eq!(create["error"]["code"], json!("read_only_role"), "{create}");
    assert_eq!(rev_of_home(&director).await, 2);
}

#[tokio::test]
async fn a_session_outside_any_director_tree_keeps_its_own_list() {
    let (base, director) = assigned_tree().await;
    let loner = member(&base, "m1", None);

    let created = call(&loner, create_args("r1", false)).await;

    assert_eq!(created["rev"], json!(1));
    assert!(base.file_of("m1").exists());
    assert_eq!(rev_of_home(&director).await, 2);
}

#[tokio::test]
async fn a_tree_caller_result_carries_role_assignee_and_peer_changes() {
    let (base, director) = assigned_tree().await;
    let manager = member(&base, "m1", Some(Role::Manager));
    let seen = call(&manager, json!({ "action": "get" })).await["seenRev"].clone();
    let own = json!({
        "action": "update", "baseRev": seen,
        "ops": [{ "op": "setStatus", "id": "i1", "status": "complete" }],
    });
    call(&manager, own).await;

    let got = call(&director, json!({ "action": "get" })).await;

    assert_eq!(got["role"], json!("director"), "{got}");
    assert_eq!(got["items"][0]["assignee"], json!("m1"), "{got}");
    assert!(got["items"][1].get("assignee").is_none(), "{got}");
    assert_eq!(
        got["peerChanges"],
        json!([{ "rev": 3, "itemId": "i1", "by": "m1", "status": "complete" }]),
        "{got}"
    );
    assert_eq!(
        call(&manager, json!({ "action": "get" })).await["role"],
        json!("manager")
    );
}

#[tokio::test]
async fn a_session_with_its_own_list_gets_no_tree_fields() {
    let host = host(true);
    call(&host, create_args("r1", false)).await;

    let got = call(&host, json!({ "action": "get" })).await;

    for key in ["role", "peerChanges", "morePeerChanges"] {
        assert!(got.get(key).is_none(), "{key}: {got}");
    }
    assert!(got["items"][0].get("assignee").is_none());
}
