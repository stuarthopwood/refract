use serde_json::json;

use super::super::*;

fn repository(id: &str, trusted: bool) -> Repository {
    serde_json::from_value(json!({
        "id": id, "path": "C:/repos/p", "name": "p", "defaultBranch": "main",
        "addedAt": "2026-01-01T00:00:00.000Z", "trusted": trusted,
    }))
    .unwrap()
}

fn session(repository_id: &str, branch_untrusted: bool) -> Session {
    serde_json::from_value(json!({
        "id": "s1", "repositoryId": repository_id, "name": "n", "branch": "b", "baseBranch": "main",
        "worktreePath": "C:/wt/b", "sessionDir": null, "currentConversation": null,
        "lastMessageCount": null, "createdAt": "x", "lastActivityAt": "x",
        "archivedAt": null, "branchUntrusted": branch_untrusted,
    }))
    .unwrap()
}

#[test]
fn a_project_the_developer_did_not_trust_never_loads_its_config() {
    let repos = [repository("r1", false)];
    assert!(!session("r1", false).loads_project_config(&repos));
}

#[test]
fn a_registry_row_without_the_flag_reads_as_untrusted() {
    let row: Repository = serde_json::from_value(json!({
        "id": "r", "path": "p", "name": "p", "defaultBranch": "main", "addedAt": "x",
    }))
    .unwrap();
    assert!(!row.trusted);
}

#[test]
fn a_trusted_project_loads_its_config() {
    let repos = [repository("r1", true)];
    assert!(session("r1", false).loads_project_config(&repos));
}

#[test]
fn a_fork_branch_never_loads_its_config_even_in_a_trusted_project() {
    let repos = [repository("r1", true)];
    assert!(!session("r1", true).loads_project_config(&repos));
}

#[test]
fn a_session_whose_project_is_missing_is_untrusted() {
    assert!(!session("gone", false).loads_project_config(&[repository("r1", true)]));
}

#[tokio::test]
async fn the_trust_decision_persists_and_unknown_projects_are_refused() {
    let dir = crate::test_scratch::path(format!("registry-trust-{}", uuid::Uuid::new_v4()));
    let mut store = RegistryStore::open(&dir).await.unwrap();
    store.add_repository(repository("r1", false)).await.unwrap();

    let updated = store.update_repository_trusted("r1", true).await.unwrap();

    assert!(updated.trusted);
    let reopened = RegistryStore::open(&dir).await.unwrap();
    assert!(reopened.get_repository("r1").unwrap().trusted);
    assert!(store.update_repository_trusted("nope", true).await.is_err());
}
