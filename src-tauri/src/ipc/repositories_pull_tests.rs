// Tests for `repositories_pull.rs`: the wire shape and the main-checkout match, as pure functions.

use serde_json::json;

use super::*;

fn session(id: &str, worktree_path: &str) -> Session {
    serde_json::from_value(json!({
        "id": id,
        "kind": "project",
        "repositoryId": "repo-1",
        "name": "test session",
        "branch": "main",
        "baseBranch": "main",
        "worktreePath": worktree_path,
        "sessionDir": null,
        "currentConversation": null,
        "lastMessageCount": null,
        "createdAt": "2026-01-01T00:00:00.000Z",
        "lastActivityAt": "2026-01-01T00:00:00.000Z",
        "archivedAt": null,
    }))
    .expect("session fixture")
}

fn personal_session(id: &str) -> Session {
    serde_json::from_value(json!({
        "id": id,
        "kind": "personal",
        "repositoryId": null,
        "name": "personal",
        "sessionDir": null,
        "currentConversation": null,
        "lastMessageCount": null,
        "createdAt": "2026-01-01T00:00:00.000Z",
        "lastActivityAt": "2026-01-01T00:00:00.000Z",
        "archivedAt": null,
    }))
    .expect("personal session fixture")
}

#[test]
fn only_sessions_working_in_the_repository_folder_itself_match() {
    let sessions = vec![
        session("in-main", "C:/Repos/app"),
        session("in-worktree", "C:/Repos/app-worktrees/feature"),
        personal_session("personal"),
    ];

    assert_eq!(
        sessions_in_main_checkout(&sessions, "C:/Repos/app"),
        vec!["in-main".to_string()]
    );
}

#[test]
fn the_folder_match_ignores_case_and_a_trailing_slash() {
    let sessions = vec![session("in-main", "C:/Repos/App/")];

    assert_eq!(
        sessions_in_main_checkout(&sessions, "C:/Repos/app"),
        vec!["in-main".to_string()]
    );
}

fn statuses(entries: &[(&str, SessionStatus)]) -> impl Fn(&str) -> Option<SessionStatus> {
    let map: HashMap<String, SessionStatus> = entries
        .iter()
        .map(|(id, status)| ((*id).to_string(), *status))
        .collect();
    move |id| map.get(id).copied()
}

#[test]
fn a_working_session_in_the_repository_folder_refuses_the_pull() {
    let sessions = vec![session("in-main", "C:/Repos/app")];

    assert!(session_working_in_main_checkout(
        &sessions,
        "C:/Repos/app",
        statuses(&[("in-main", SessionStatus::Working)])
    ));
}

#[test]
fn a_session_waiting_on_the_user_in_the_repository_folder_refuses_the_pull() {
    let sessions = vec![session("in-main", "C:/Repos/app")];

    assert!(session_working_in_main_checkout(
        &sessions,
        "C:/Repos/app",
        statuses(&[("in-main", SessionStatus::NeedsYou)])
    ));
}

#[test]
fn an_idle_session_in_the_repository_folder_allows_the_pull() {
    let sessions = vec![session("in-main", "C:/Repos/app")];

    assert!(!session_working_in_main_checkout(
        &sessions,
        "C:/Repos/app",
        statuses(&[("in-main", SessionStatus::Idle)])
    ));
}

#[test]
fn a_session_with_no_live_agent_allows_the_pull() {
    let sessions = vec![session("in-main", "C:/Repos/app")];

    assert!(!session_working_in_main_checkout(
        &sessions,
        "C:/Repos/app",
        statuses(&[])
    ));
}

#[test]
fn a_session_working_in_a_worktree_allows_the_pull() {
    let sessions = vec![
        session("in-main", "C:/Repos/app"),
        session("in-worktree", "C:/Repos/app-worktrees/feature"),
    ];

    assert!(!session_working_in_main_checkout(
        &sessions,
        "C:/Repos/app",
        statuses(&[
            ("in-main", SessionStatus::Idle),
            ("in-worktree", SessionStatus::Working)
        ])
    ));
}

#[test]
fn a_pulled_result_serialises_to_the_contract() {
    let result = PullOriginResult::from(PullOutcome::Pulled {
        branch: "main".to_string(),
        commits: 3,
    });

    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        json!({ "outcome": "pulled", "branch": "main", "commits": 3 })
    );
}

#[test]
fn an_up_to_date_result_serialises_to_the_contract() {
    let result = PullOriginResult::from(PullOutcome::UpToDate {
        branch: "main".to_string(),
    });

    assert_eq!(
        serde_json::to_value(&result).unwrap(),
        json!({ "outcome": "upToDate", "branch": "main" })
    );
}

#[test]
fn every_refusal_serialises_with_its_camel_case_reason_and_a_message() {
    let cases = [
        (Reason::Dirty, "dirty"),
        (Reason::Detached, "detached"),
        (Reason::NoUpstream, "noUpstream"),
        (Reason::Diverged, "diverged"),
        (Reason::SessionWorking, "sessionWorking"),
        (Reason::NoOrigin, "noOrigin"),
    ];

    for (reason, wire) in cases {
        let value = serde_json::to_value(reason.refused()).unwrap();
        assert_eq!(value["outcome"], "refused");
        assert_eq!(value["reason"], wire);
        assert!(!value["message"].as_str().unwrap().is_empty());
    }
}

#[test]
fn git_refusals_map_to_the_matching_wire_reason() {
    let cases = [
        (PullRefusal::Dirty, Reason::Dirty),
        (PullRefusal::Detached, Reason::Detached),
        (PullRefusal::NoUpstream, Reason::NoUpstream),
        (PullRefusal::Diverged, Reason::Diverged),
        (PullRefusal::NoOrigin, Reason::NoOrigin),
    ];

    for (refusal, reason) in cases {
        assert_eq!(
            PullOriginResult::from(PullOutcome::Refused(refusal)),
            reason.refused()
        );
    }
}
