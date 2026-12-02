use super::*;
use crate::session::subagents::test_support::agent_fixture;

#[test]
fn create_carries_the_trimmed_objective_and_an_optional_budget() {
    assert_eq!(
        request_json("create", Some("  ship it \n"), None),
        Some(json!({ "type": "goal", "op": "create", "objective": "ship it" }))
    );
    assert_eq!(
        request_json("create", Some("ship it"), Some(50_000)),
        Some(
            json!({ "type": "goal", "op": "create", "objective": "ship it", "token_budget": 50_000 })
        )
    );
}

#[test]
fn create_without_a_usable_objective_is_not_sent() {
    assert_eq!(request_json("create", None, None), None);
    assert_eq!(request_json("create", Some(" \t\n"), None), None);
}

#[test]
fn pause_resume_and_drop_send_only_the_op() {
    for op in ["pause", "resume", "drop"] {
        // An objective or budget is ignored: omp acts on its own current goal.
        assert_eq!(
            request_json(op, Some("ignored"), Some(1)),
            Some(json!({ "type": "goal", "op": op }))
        );
    }
}

#[test]
fn an_op_refract_never_sends_is_refused() {
    // `complete` belongs to the agent's own goal tool, never to the user's pill.
    for op in ["complete", "", "CREATE", "status"] {
        assert_eq!(request_json(op, Some("x"), None), None, "{op}");
    }
}

#[test]
fn only_ops_that_start_or_continue_work_are_refused_in_plan() {
    assert!(refused_in_plan("create"));
    assert!(refused_in_plan("resume"));
    // Pausing or dropping must stay possible after switching to Plan with a goal still held.
    assert!(!refused_in_plan("pause"));
    assert!(!refused_in_plan("drop"));
}

#[tokio::test]
async fn create_and_resume_are_refused_in_plan_before_anything_is_sent() {
    let fx = agent_fixture(false).await;
    working_mode::set_launched_plan_for_test(&fx.agent, true).await;

    for (op, objective) in [("create", Some("ship it")), ("resume", None)] {
        let err = fx
            .agent
            .goal_request(op, objective, None)
            .await
            .unwrap_err();
        assert_eq!(err.code, "disabled", "{op}");
        assert_eq!(err.message, PLAN_REFUSAL, "{op}");
    }
}

#[tokio::test]
async fn outside_plan_a_session_without_a_process_gets_a_typed_error() {
    let fx = agent_fixture(false).await;
    working_mode::set_launched_plan_for_test(&fx.agent, false).await;

    // Plan refuses `create` first, so reaching "not running" proves the Plan guard let this one through.
    for (op, objective) in [("create", Some("ship it")), ("pause", None), ("drop", None)] {
        let err = fx
            .agent
            .goal_request(op, objective, None)
            .await
            .unwrap_err();
        assert_eq!(err.code, "agent-not-running", "{op}");
    }
}

#[tokio::test]
async fn pause_and_drop_are_not_blocked_by_plan() {
    let fx = agent_fixture(false).await;
    working_mode::set_launched_plan_for_test(&fx.agent, true).await;

    for op in ["pause", "drop"] {
        let err = fx.agent.goal_request(op, None, None).await.unwrap_err();
        assert_eq!(err.code, "agent-not-running", "{op}");
    }
}

#[tokio::test]
async fn an_invalid_request_is_refused_before_any_process_check() {
    let fx = agent_fixture(false).await;

    let err = fx
        .agent
        .goal_request("create", Some("  "), None)
        .await
        .unwrap_err();

    assert_eq!(err.code, "invalid-argument");
}

fn goal_frame(status: &str) -> Value {
    json!({
        "type": "goal_updated",
        "goal": { "id": "g1", "objective": "count", "status": status, "tokensUsed": 7 },
    })
}

/// P1 (spec 142): omp pauses the goal itself on an abort, so Refract adds nothing to `chat.stop`
/// and the pill reads Paused from the `goal_updated` frame omp sends.
#[tokio::test]
async fn an_abort_that_pauses_the_goal_reaches_the_pill_from_goal_updated() {
    let fx = agent_fixture(true).await;
    goal::on_frame(&fx.agent, "goal_updated", &goal_frame("active")).await;

    goal::on_frame(&fx.agent, "goal_updated", &goal_frame("paused")).await;

    let last = goal::last_for_test(&fx.agent).await.unwrap();
    assert_eq!(last["status"], "paused");
    assert_eq!(last["objective"], "count");
}

/// Answers `get_state` with no goal and logs every command, like omp after `new_session` (P2).
const NEW_SESSION_STUB: &str = r#"
const fs = require('fs');
const log = process.argv[2];
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let at;
  while ((at = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, at);
    buf = buf.slice(at + 1);
    if (!line.trim()) continue;
    fs.appendFileSync(log, line + '\n');
    const cmd = JSON.parse(line);
    const data = cmd.type === 'get_state' ? { sessionFile: 'a.jsonl', messageCount: 0, goal: null } : {};
    process.stdout.write(JSON.stringify({ id: cmd.id, type: 'response', command: cmd.type, success: true, data }) + '\n');
  }
});
"#;

/// P2 (spec 142): `new_session` clears omp's goal, so Refract sends no `drop` and the pill follows
/// the `get_state` that `start_new_conversation` already re-reads.
#[tokio::test]
async fn a_new_conversation_sends_no_drop_and_clears_the_pill() {
    let fx = agent_fixture(true).await;
    let dir = crate::test_scratch::path(format!("goal-new-conversation-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir).await.unwrap();
    crate::store::handoff_notes::use_dir_for_test(dir.clone());
    let (script, log) = (dir.join("stub.js"), dir.join("rpc.jsonl"));
    tokio::fs::write(&script, NEW_SESSION_STUB).await.unwrap();
    let mut command = tokio::process::Command::new("node");
    command.arg(&script).arg(&log).current_dir(&dir);
    {
        let mut state = fx.agent.state.lock().await;
        state.process = Some(std::sync::Arc::new(
            crate::omp::process::OmpProcess::from_command(command).unwrap(),
        ));
        state.status = crate::session::SessionStatus::Idle;
    }
    goal::on_frame(&fx.agent, "goal_updated", &goal_frame("active")).await;

    fx.agent.start_new_conversation().await.unwrap();

    assert_eq!(goal::last_for_test(&fx.agent).await, Some(Value::Null));
    let sent = tokio::fs::read_to_string(&log).await.unwrap();
    assert!(sent.contains("new_session"), "{sent}");
    assert!(!sent.contains("\"type\":\"goal\""), "{sent}");
    let process = fx.agent.state.lock().await.process.take();
    process.unwrap().stop().await;
}
