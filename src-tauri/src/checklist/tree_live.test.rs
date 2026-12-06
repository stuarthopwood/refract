use super::*;
use crate::session::subagents::test_support::{agent_fixture, AgentFixture};
use crate::session::working_mode::{
    keep_modes_in_scratch_for_test, persist_mode_for_test, set_away_from_director_for_test,
};
use crate::store::registry::Session;

/// Adds a Session shaped like the fixture's, with its own id and parent; it never gets an agent.
async fn add_session(fx: &AgentFixture, id: &str, parent: Option<&str>, manager: bool) {
    let mut registry = fx.manager.registry.lock().await;
    let mut row: Session = registry.snapshot().sessions[0].clone();
    row.id = id.to_string();
    row.parent_session_id = parent.map(str::to_string);
    row.worktree_path = Some(format!("{}-{id}", row.worktree_path.as_deref().unwrap()));
    row.branch = Some(id.to_string());
    row.manager = manager;
    registry.add_session(row).await.unwrap();
}

#[tokio::test]
async fn a_cold_director_root_still_routes_its_manager_to_the_home_list() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    add_session(&fx, "cold-director", None, false).await;
    add_session(&fx, "its-manager", Some("cold-director"), true).await;
    persist_mode_for_test("cold-director", WorkingMode::Director).await;

    let got = resolve_live(&fx.manager.registry, &fx.manager, "its-manager").await;

    assert!(fx.manager.get_agent("cold-director").is_none());
    let tree = got.expect("a stored Director owns the tree");
    assert_eq!(tree.home_id, "cold-director");
    assert_eq!(tree.role.as_str(), "manager");
}

#[tokio::test]
async fn a_cold_root_stored_in_another_mode_leaves_its_manager_on_its_own_list() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    add_session(&fx, "cold-root", None, false).await;
    add_session(&fx, "its-manager", Some("cold-root"), true).await;
    persist_mode_for_test("cold-root", WorkingMode::Plan).await;

    assert_eq!(
        resolve_live(&fx.manager.registry, &fx.manager, "its-manager").await,
        None
    );
}

#[tokio::test]
async fn a_director_that_is_away_still_owns_the_tree() {
    let fx = agent_fixture(false).await;
    add_session(&fx, "its-manager", Some(&fx.id), true).await;
    set_away_from_director_for_test(&fx.agent).await;

    let tree = resolve_live(&fx.manager.registry, &fx.manager, "its-manager")
        .await
        .expect("Away from Director keeps the Director's tree");

    assert_eq!(tree.home_id, fx.id);
}

async fn give_list(fx: &AgentFixture, id: &str) {
    let live = LiveSession::check(id, |_| true, |_| false).unwrap();
    fx.manager
        .checklists()
        .apply(&live, |file| {
            file.active = Some(crate::checklist::test_support::checklist(Vec::new()));
            Ok(())
        })
        .await
        .unwrap();
}

async fn announced(fx: &AgentFixture, sessions: &[&str]) -> Vec<Value> {
    let sessions: Vec<String> = sessions.iter().map(|s| s.to_string()).collect();
    let seen = std::sync::Mutex::new(Vec::new());
    announce_reads(&fx.manager.registry, &fx.manager, &sessions, |payload| {
        seen.lock().unwrap().push(payload)
    })
    .await;
    seen.into_inner().unwrap()
}

#[tokio::test]
async fn a_manager_whose_root_left_director_mode_is_told_its_own_list_and_nobody_else_is() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    add_session(&fx, "root", None, false).await;
    add_session(&fx, "its-manager", Some("root"), true).await;
    persist_mode_for_test("root", WorkingMode::Plan).await;
    give_list(&fx, "its-manager").await;
    give_list(&fx, "root").await;

    let got = announced(&fx, &["its-manager"]).await;

    assert_eq!(got.len(), 1);
    assert_eq!(got[0]["sessionId"], "its-manager");
}

#[tokio::test]
async fn a_session_whose_home_has_no_list_is_skipped() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    add_session(&fx, "root", None, false).await;
    add_session(&fx, "its-manager", Some("root"), true).await;
    persist_mode_for_test("root", WorkingMode::Plan).await;

    assert!(announced(&fx, &["its-manager"]).await.is_empty());
}

#[tokio::test]
async fn a_directors_home_is_heard_by_every_member_and_a_member_by_itself() {
    let fx = agent_fixture(false).await;
    keep_modes_in_scratch_for_test(fx.dir.clone());
    add_session(&fx, "director", None, false).await;
    add_session(&fx, "m1", Some("director"), true).await;
    add_session(&fx, "m2", Some("director"), true).await;
    persist_mode_for_test("director", WorkingMode::Director).await;

    let mut everyone = audience_live(&fx.manager.registry, &fx.manager, "director").await;
    everyone.sort();

    assert_eq!(everyone, ["director", "m1", "m2"]);
    assert_eq!(
        audience_live(&fx.manager.registry, &fx.manager, "m1").await,
        ["m1"]
    );
}
