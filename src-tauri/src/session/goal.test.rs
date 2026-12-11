use super::*;
use serde_json::json;

fn goal_object(status: &str) -> Value {
    json!({
        "id": "g1",
        "objective": "count to 50",
        "status": status,
        "tokensUsed": 120,
        "timeUsedSeconds": 3,
        "createdAt": 1,
        "updatedAt": 2,
    })
}

fn wrapper(status: &str, enabled: bool) -> Value {
    json!({ "enabled": enabled, "mode": "active", "goal": goal_object(status) })
}

fn view(status: &str) -> Value {
    json!({
        "status": status,
        "objective": "count to 50",
        "tokensUsed": 120,
        "tokenBudget": null,
    })
}

#[test]
fn only_an_active_or_paused_goal_is_carried_to_a_new_conversation() {
    let mut budgeted = view("active");
    budgeted["tokenBudget"] = json!(5000);
    assert_eq!(
        carried_from_view(&budgeted),
        Some(Carried {
            objective: "count to 50".into(),
            token_budget: Some(5000),
            paused: false
        })
    );
    assert!(carried_from_view(&view("paused")).unwrap().paused);
    assert_eq!(carried_from_view(&view("complete")), None);
    assert_eq!(carried_from_view(&Value::Null), None);
}

#[test]
fn get_state_goal_shapes_map_to_the_view() {
    assert_eq!(
        state_from_value(Some(&wrapper("active", true))),
        Some(view("active"))
    );
    assert_eq!(
        state_from_value(Some(&wrapper("paused", false))),
        Some(view("paused"))
    );
    assert_eq!(
        state_from_value(Some(&wrapper("complete", false))),
        Some(view("complete"))
    );
}

#[test]
fn a_null_goal_clears_and_a_missing_field_claims_nothing() {
    assert_eq!(state_from_value(Some(&Value::Null)), Some(Value::Null));
    assert_eq!(state_from_value(None), None);
}

#[test]
fn a_wrapper_without_a_usable_goal_claims_nothing() {
    assert_eq!(state_from_value(Some(&json!({ "enabled": true }))), None);
    assert_eq!(
        state_from_value(Some(&json!({ "goal": { "status": "active" } }))),
        None
    );
}

#[test]
fn the_token_budget_is_carried_when_omp_sets_one() {
    let mut inner = goal_object("active");
    inner["tokenBudget"] = json!(5000);
    let frame = json!({ "type": "goal_updated", "goal": inner });

    let goal = state_from_frame("goal_updated", &frame).unwrap();

    assert_eq!(goal["tokenBudget"], json!(5000));
    assert_eq!(
        goal.as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect::<std::collections::BTreeSet<_>>(),
        ["objective", "status", "tokenBudget", "tokensUsed"]
            .into_iter()
            .collect()
    );
}

#[test]
fn a_goal_updated_frame_reads_its_inner_goal_and_pause_reads_paused() {
    let frame = json!({ "type": "goal_updated", "goal": goal_object("paused"), "state": wrapper("paused", false) });

    assert_eq!(
        state_from_frame("goal_updated", &frame),
        Some(view("paused"))
    );
}

#[test]
fn a_goal_updated_frame_with_a_null_goal_clears() {
    let frame = json!({ "type": "goal_updated", "goal": null });

    assert_eq!(state_from_frame("goal_updated", &frame), Some(Value::Null));
}

#[test]
fn unrelated_frames_claim_nothing() {
    let frame = json!({ "type": "agent_start", "goal": goal_object("active") });

    assert_eq!(state_from_frame("agent_start", &frame), None);
    assert_eq!(state_from_frame("goal_updated", &json!({})), None);
}

#[test]
fn only_a_changed_claim_is_emitted() {
    let mut state = State::default();

    assert!(state.changed(&Value::Null), "first claim always goes out");
    assert!(!state.changed(&Value::Null));
    assert!(state.changed(&view("active")));
    assert!(!state.changed(&view("active")));
    assert!(state.changed(&view("paused")));
}

fn state_with(status: &str) -> Value {
    json!({ "goal": wrapper(status, true) })
}

fn frame_with(status: &str) -> Value {
    json!({ "type": "goal_updated", "goal": goal_object(status) })
}

/// The statuses sent to the renderer for `id`, oldest first.
fn sent_statuses(id: &str) -> Vec<String> {
    crate::events::goal::payloads_for_test(id, crate::events::GOAL_UPDATE)
        .iter()
        .map(|p| p["goal"]["status"].as_str().unwrap_or("none").to_string())
        .collect()
}

#[tokio::test]
async fn a_re_read_that_a_newer_frame_overtook_is_dropped() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    let frames_before = frames_seen(&fx.agent).await;

    // The frame lands while omp is still answering the `get_state` that was sent first.
    on_frame(&fx.agent, "goal_updated", &frame_with("paused")).await;
    on_reread(&fx.agent, &state_with("active"), frames_before).await;

    assert_eq!(sent_statuses(&fx.id), ["paused"]);
    assert_eq!(last_for_test(&fx.agent).await.unwrap()["status"], "paused");
}

#[tokio::test]
async fn a_re_read_with_no_newer_frame_is_applied() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    on_frame(&fx.agent, "goal_updated", &frame_with("active")).await;
    let frames_before = frames_seen(&fx.agent).await;

    on_reread(&fx.agent, &state_with("paused"), frames_before).await;

    assert_eq!(sent_statuses(&fx.id), ["active", "paused"]);
}

#[tokio::test]
async fn a_frame_with_an_unchanged_goal_still_counts_as_newer() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    on_frame(&fx.agent, "goal_updated", &frame_with("active")).await;
    let frames_before = frames_seen(&fx.agent).await;

    on_frame(&fx.agent, "goal_updated", &frame_with("active")).await;
    on_reread(&fx.agent, &state_with("paused"), frames_before).await;

    assert_eq!(sent_statuses(&fx.id), ["active"]);
}

/// Frames and re-reads race for the lock; whichever wins, the last event sent must be the claim the
/// state ends up holding, or the pill would show a goal omp no longer has.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_last_event_sent_is_always_the_claim_held() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    let mut tasks = Vec::new();
    for i in 0..64 {
        let agent = fx.agent.clone();
        let status = if i % 2 == 0 { "active" } else { "paused" };
        tasks.push(tokio::spawn(async move {
            if i % 3 == 0 {
                on_sync_from_state(&agent, &state_with(status)).await;
            } else {
                on_frame(&agent, "goal_updated", &frame_with(status)).await;
            }
        }));
    }
    for task in tasks {
        task.await.unwrap();
    }

    let held = last_for_test(&fx.agent).await.unwrap();
    let sent = crate::events::goal::payloads_for_test(&fx.id, crate::events::GOAL_UPDATE);
    assert_eq!(sent.last().unwrap()["goal"], held);
}

#[tokio::test]
async fn launch_clears_the_claim_without_emitting_so_the_next_report_goes_out() {
    let fx = crate::session::subagents::test_support::agent_fixture(false).await;
    on_frame(&fx.agent, "goal_updated", &frame_with("active")).await;

    on_launch(&fx.agent).await;

    assert_eq!(last_for_test(&fx.agent).await, None);
    assert_eq!(sent_statuses(&fx.id), ["active"]);
    on_sync_from_state(&fx.agent, &json!({ "goal": null })).await;
    assert_eq!(sent_statuses(&fx.id), ["active", "none"]);
}
