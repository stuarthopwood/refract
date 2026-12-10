// Delete without a card (#2822): only the caller's own clean descendant goes unasked; every other
// delete asks. Each test uses its own repository id because the tree gate is process-wide.
use super::super::router::DENIED;
use super::super::sessions_end::tests::{host_in, parts, row, FakeHost};
use super::*;

/// me -> kid -> grandkid, plus an unrelated root `other`.
fn tree(repo: &str) -> Vec<Session> {
    vec![
        row("me", repo, None),
        row("kid", repo, Some("me")),
        row("grandkid", repo, Some("kid")),
        row("other", repo, None),
    ]
}

async fn fresh() -> FakeHost {
    let repo = format!("repo-{}", uuid::Uuid::new_v4());
    host_in(&repo, tree(&repo)).await
}

async fn delete(h: &Arc<FakeHost>, id: &str) -> Result<Value, ToolError> {
    run_with(h, EndTool::Delete, &json!({ "id": id })).await
}

fn set_counts(h: &FakeHost, uncommitted: i64, unpushed: i64) {
    *h.worktree_counts.lock().unwrap() = (uncommitted, unpushed);
}

/// Unreadable, as the fake host reports it.
fn make_unreadable(h: &FakeHost) {
    set_counts(h, -1, -1);
}

fn card_lines(h: &FakeHost) -> Vec<String> {
    parts(&h.cards.lock().unwrap()[0]).1
}

#[tokio::test]
async fn a_clean_descendant_is_deleted_without_a_card_in_every_mode() {
    for yolo in [false, true] {
        for target in ["kid", "grandkid"] {
            let mut h = fresh().await;
            h.yolo = yolo;
            let h = Arc::new(h);
            let out = delete(&h, target).await.unwrap();
            assert_eq!(out, json!({ "outcome": "deleting", "id": target }));
            assert_eq!(h.card_count(), 0, "{target} yolo={yolo}");
            assert_eq!(
                h.calls(),
                [format!("precheck:{target}"), format!("delete:{target}")]
            );
            assert_eq!(
                *h.deleted_with.lock().unwrap(),
                [ConfirmedCounts {
                    uncommitted: 0,
                    unpushed: 0
                }]
            );
        }
    }
}

#[tokio::test]
async fn a_descendant_with_uncommitted_files_or_unpushed_commits_asks() {
    for (uncommitted, unpushed) in [(2, 0), (0, 1)] {
        for yolo in [false, true] {
            let mut h = fresh().await;
            h.yolo = yolo;
            set_counts(&h, uncommitted, unpushed);
            let h = Arc::new(h);
            delete(&h, "kid").await.unwrap();
            assert_eq!(h.card_count(), 1, "({uncommitted},{unpushed}) yolo={yolo}");
            assert_eq!(
                *h.deleted_with.lock().unwrap(),
                [ConfirmedCounts {
                    uncommitted,
                    unpushed
                }]
            );
        }
    }
}

// The fake host hands back counts directly and cannot model a missing worktree folder; for one,
// the real counts come from the branch graph (`worktree_delete_check`, whose own tests pin that
// path), so this pins what the tool does with the (0, n) those counts give.
#[tokio::test]
async fn a_missing_worktree_folder_whose_branch_has_an_unpushed_commit_asks_in_every_mode() {
    for yolo in [false, true] {
        let mut h = fresh().await;
        h.yolo = yolo;
        set_counts(&h, 0, 1);
        let h = Arc::new(h);
        delete(&h, "kid").await.unwrap();
        assert_eq!(h.card_count(), 1, "yolo={yolo}");
        assert_eq!(
            *h.deleted_with.lock().unwrap(),
            [ConfirmedCounts {
                uncommitted: 0,
                unpushed: 1
            }]
        );
    }
}

#[tokio::test]
async fn a_denied_dirty_descendant_delete_never_reaches_delete() {
    let mut h = fresh().await;
    h.approve = false;
    set_counts(&h, 1, 0);
    let h = Arc::new(h);
    assert_eq!(delete(&h, "kid").await.unwrap_err().code, DENIED);
    assert_eq!(h.calls(), ["precheck:kid"]);
}

#[tokio::test]
async fn a_session_outside_the_own_tree_asks_even_when_clean_and_in_yolo() {
    for yolo in [false, true] {
        let mut h = fresh().await;
        h.yolo = yolo;
        let h = Arc::new(h);
        delete(&h, "other").await.unwrap();
        assert_eq!(h.card_count(), 1, "yolo={yolo}");
        assert_eq!(h.calls(), ["precheck:other", "delete:other"]);
    }
}

#[tokio::test]
async fn an_unreadable_repository_asks_and_the_approved_card_is_refused() {
    for yolo in [false, true] {
        for target in ["kid", "other"] {
            let mut h = fresh().await;
            h.yolo = yolo;
            make_unreadable(&h);
            let h = Arc::new(h);
            let error = delete(&h, target).await.unwrap_err();
            assert_eq!(error.code, DELETE_REFUSED, "{target} yolo={yolo}");
            assert_eq!(h.card_count(), 1, "{target} yolo={yolo}");
            assert!(
                card_lines(&h).iter().any(|l| l.contains("could not read")),
                "{:?}",
                card_lines(&h)
            );
            assert_eq!(h.calls(), [format!("precheck:{target}")]);
        }
    }
}

/// The plan and counts as `run_with` takes them before the card, then `commit` as an unasked call.
async fn commit_unasked(h: &Arc<FakeHost>, target: &str, repo: &str) -> Result<Value, ToolError> {
    let sessions = sessions_of(&**h).await;
    let row = sessions.iter().find(|s| s.id == target).unwrap();
    let plan = plan_for(&**h, EndTool::Delete, &sessions, row, false)
        .await
        .unwrap();
    // Between the plan and the commit; the callers change the registry or the counts here.
    commit(
        h.clone(),
        EndTool::Delete,
        target.into(),
        false,
        repo.into(),
        plan,
        Approval {
            asked: false,
            counts: Some(ConfirmedCounts {
                uncommitted: 0,
                unpushed: 0,
            }),
        },
    )
    .await
}

#[tokio::test]
async fn an_unasked_delete_is_cancelled_when_the_worktree_turns_dirty_or_unreadable() {
    for (uncommitted, unpushed) in [(1, 0), (0, 1), (-1, -1)] {
        let repo = format!("repo-{}", uuid::Uuid::new_v4());
        let h = Arc::new(host_in(&repo, tree(&repo)).await);
        let sessions = sessions_of(&*h).await;
        let kid = sessions.iter().find(|s| s.id == "kid").unwrap();
        let plan = plan_for(&*h, EndTool::Delete, &sessions, kid, false)
            .await
            .unwrap();
        set_counts(&h, uncommitted, unpushed);
        let result = commit(
            h.clone(),
            EndTool::Delete,
            "kid".into(),
            false,
            repo,
            plan,
            Approval {
                asked: false,
                counts: Some(ConfirmedCounts {
                    uncommitted: 0,
                    unpushed: 0,
                }),
            },
        )
        .await;
        assert_eq!(
            result.unwrap_err().code,
            CANCELLED,
            "({uncommitted},{unpushed})"
        );
        assert!(h.calls().is_empty(), "({uncommitted},{unpushed})");
    }
}

#[tokio::test]
async fn an_unasked_delete_is_cancelled_when_the_target_leaves_the_own_tree() {
    let repo = format!("repo-{}", uuid::Uuid::new_v4());
    let h = Arc::new(host_in(&repo, tree(&repo)).await);
    let sessions = sessions_of(&*h).await;
    let kid = sessions.iter().find(|s| s.id == "kid").unwrap();
    let plan = plan_for(&*h, EndTool::Delete, &sessions, kid, false)
        .await
        .unwrap();
    h.registry
        .lock()
        .await
        .update_session(
            "kid",
            crate::store::registry::SessionPatch {
                parent_session_id: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let result = commit(
        h.clone(),
        EndTool::Delete,
        "kid".into(),
        false,
        repo,
        plan,
        Approval {
            asked: false,
            counts: Some(ConfirmedCounts {
                uncommitted: 0,
                unpushed: 0,
            }),
        },
    )
    .await;
    assert_eq!(result.unwrap_err().code, CANCELLED);
    assert!(h.calls().is_empty());
}

#[tokio::test]
async fn an_unasked_delete_whose_plan_and_counts_still_hold_goes_ahead() {
    let repo = format!("repo-{}", uuid::Uuid::new_v4());
    let h = Arc::new(host_in(&repo, tree(&repo)).await);
    let out = commit_unasked(&h, "kid", &repo).await.unwrap();
    assert_eq!(out, json!({ "outcome": "deleting", "id": "kid" }));
    assert_eq!(h.calls(), ["delete:kid"]);
}

#[tokio::test]
async fn a_delete_with_live_children_warns_they_become_root_sessions() {
    let h = fresh().await;
    set_counts(&h, 1, 0);
    let h = Arc::new(h);
    delete(&h, "kid").await.unwrap();
    assert!(card_lines(&h)
        .iter()
        .any(|l| l.contains("become root Sessions")));
}

#[tokio::test]
async fn a_missing_or_already_deleting_session_ends_the_call_without_a_card() {
    // -2 and -3 make the fake host's `delete_counts` fail as the real one does for those cases.
    for (marker, expected) in [(-2, NOT_FOUND), (-3, INVALID_STATE)] {
        for target in ["kid", "other"] {
            for yolo in [false, true] {
                let mut h = fresh().await;
                h.yolo = yolo;
                set_counts(&h, marker, 0);
                let h = Arc::new(h);
                let error = delete(&h, target).await.unwrap_err();
                assert_eq!(error.code, expected, "{target} yolo={yolo}");
                assert_eq!(h.card_count(), 0, "{target} yolo={yolo}");
                assert_eq!(h.calls(), [format!("precheck:{target}")]);
            }
        }
    }
}

#[tokio::test]
async fn an_unasked_delete_stops_when_the_re_read_finds_the_session_gone_or_already_deleting() {
    for (marker, expected) in [(-2, CANCELLED), (-3, INVALID_STATE)] {
        let repo = format!("repo-{}", uuid::Uuid::new_v4());
        let h = Arc::new(host_in(&repo, tree(&repo)).await);
        set_counts(&h, marker, 0);
        let error = commit_unasked(&h, "kid", &repo).await.unwrap_err();
        assert_eq!(error.code, expected, "marker {marker}");
        assert!(h.calls().is_empty(), "marker {marker}");
    }
}
