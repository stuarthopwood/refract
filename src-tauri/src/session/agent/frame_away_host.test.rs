// Away mode answers a Refract host-tool card the way it answers an OMP approval: at once, never
// approved. A card only the developer may answer is declined under its own kind.

use serde_json::{json, Value};

use crate::agent_tools::approval::{self, Decision};
use crate::agent_tools::handoff_target::{needs_card, Relationship};
use crate::agent_tools::router::tests::approval_waiter;
use crate::agent_tools::router::{ToolError, DENIED};
use crate::omp::transcript::RequestResolution;
use crate::session::agent::pause_subagents::fixture::{fixture, fixture_with, Fixture, Stub};
use crate::session::agent::{PendingRequest, SessionStatus};
use crate::session::working_mode::away::{
    enter_for_test, leave_for_test, steer_idle, summarise, sweep, APPROVAL_DENIAL, DENIED_STEER,
    NEEDS_DEVELOPER_STEER,
};

const DELETE: &str = "refract_delete_session";

async fn away_fixture() -> Fixture {
    let fx = fixture(&[], &[]).await;
    enter_for_test(&fx.agent).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    fx
}

fn host_card(call_id: &str, must_ask: bool) -> PendingRequest {
    approval::session_card(
        call_id,
        DELETE,
        "Delete Session s1".into(),
        vec![],
        must_ask,
    )
}

async fn steer_messages(fx: &Fixture) -> Vec<Value> {
    fx.until_rpc("prompt").await;
    fx.rpcs()
        .await
        .into_iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].clone())
        .collect()
}

/// Raises the card with a tool call waiting on it, as a host tool does; a card nobody waits for
/// reads as an ended call and Away answers it with nothing.
async fn raise(fx: &Fixture, card: PendingRequest) {
    let PendingRequest::Approval { request_id, .. } = &card else {
        panic!("expected an approval card");
    };
    let wait = fx.agent.tool_router().wait_for(request_id);
    tokio::spawn(async move {
        let _ = wait.await;
    });
    fx.agent.tool_raise_approval(card).await;
}

// Mutation: drop the `on_request` call in `tool_raise_approval`.
#[tokio::test]
async fn away_denies_a_policy_host_card_at_once() {
    let fx = away_fixture().await;

    raise(&fx, host_card("c1", false)).await;

    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(fx.agent.status().await, SessionStatus::Working);
    assert_eq!(steer_messages(&fx).await, vec![json!(DENIED_STEER)]);
    assert_eq!(
        fx.notices().await,
        vec![format!(
            "Automatic (Away mode): denied approval for \"{DELETE} Delete Session s1\". {APPROVAL_DENIAL}"
        )]
    );
    fx.finish().await;
}

// Mutation: ignore `must_ask` in `on_request`, so the card is denied by policy.
#[tokio::test]
async fn away_declines_a_must_ask_host_card_under_its_own_kind() {
    let fx = away_fixture().await;

    raise(&fx, host_card("c2", true)).await;

    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(fx.agent.status().await, SessionStatus::Working);
    assert_eq!(
        steer_messages(&fx).await,
        vec![json!(NEEDS_DEVELOPER_STEER)]
    );
    assert_eq!(
        fx.notices().await,
        vec![format!(
            "Automatic (Away mode): declined \"{DELETE} Delete Session s1\": it needs the developer."
        )]
    );
    fx.finish().await;
}

// Mutation: drop the `NeedsDeveloper` arm of `summary_text`, or file the card under `Denied`.
#[tokio::test]
async fn the_away_summary_lists_a_declined_must_ask_card_apart_from_a_denial() {
    let fx = away_fixture().await;
    raise(&fx, host_card("c3", true)).await;
    raise(&fx, host_card("c4", false)).await;
    fx.until_notices(2).await;

    summarise(&fx.agent).await;

    let notices = fx.notices().await;
    let card = notices.last().unwrap();
    let target = format!("{DELETE} Delete Session s1");
    assert!(
        card.contains(&format!("- Declined \"{target}\": it needs you")),
        "{card}"
    );
    assert!(
        card.contains(&format!("- Denied approval for \"{target}\".")),
        "{card}"
    );
    fx.finish().await;
}

// Mutation: answer the card outside Away too (call `deny_approval` without the `is_away` gate).
#[tokio::test]
async fn outside_away_a_host_card_stays_pending_whatever_its_flag() {
    let fx = fixture(&[], &[]).await;
    enter_for_test(&fx.agent).await;
    leave_for_test(&fx.agent).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;

    fx.agent.tool_raise_approval(host_card("c5", false)).await;
    fx.agent.tool_raise_approval(host_card("c6", true)).await;

    assert_eq!(fx.agent.pending_requests().await.len(), 2);
    assert_eq!(fx.agent.status().await, SessionStatus::NeedsYou);
    assert!(fx.notices().await.is_empty());

    fx.agent
        .tool_resolve_approval("refract-tool-c5", RequestResolution::Cancelled)
        .await;
    fx.agent
        .tool_resolve_approval("refract-tool-c6", RequestResolution::Cancelled)
        .await;
    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(fx.agent.status().await, SessionStatus::Working);
    fx.finish().await;
}

// Mutation: send the entry sweep past `Approval` requests.
#[tokio::test]
async fn entering_away_answers_a_host_card_already_pending() {
    let fx = fixture(&[], &[]).await;
    enter_for_test(&fx.agent).await;
    leave_for_test(&fx.agent).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    raise(&fx, host_card("c7", true)).await;
    assert_eq!(fx.agent.pending_requests().await.len(), 1);

    enter_for_test(&fx.agent).await;
    sweep(&fx.agent).await;

    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(fx.agent.status().await, SessionStatus::Working);
    assert_eq!(
        steer_messages(&fx).await,
        vec![json!(NEEDS_DEVELOPER_STEER)]
    );
    fx.finish().await;
}

// Mutation: build the OMP-frame approval with `must_ask: true` in `classify_dialog`.
#[tokio::test]
async fn an_omp_frame_approval_is_never_must_ask_and_keeps_the_policy_denial() {
    let fx = away_fixture().await;
    let frame = json!({
        "type": "extension_ui_request", "id": "appr-1", "method": "select",
        "title": "Allow tool: bash\nCommand: ls", "options": ["Allow", "Deny"],
    });

    fx.agent.handle_frame(frame).await;
    fx.until_rpc("extension_ui_response").await;

    let notices = fx.notices().await;
    assert!(
        notices[0].contains("denied approval for \"bash ls\""),
        "{notices:?}"
    );
    assert_eq!(steer_messages(&fx).await, vec![json!(DENIED_STEER)]);
    fx.finish().await;
}

/// The caller's side of a host card: the error the tool call returns once the card is answered.
async fn tool_result(fx: &Fixture, card: PendingRequest) -> ToolError {
    let PendingRequest::Approval { request_id, .. } = &card else {
        panic!("expected an approval card");
    };
    let wait = approval_waiter(fx.agent.tool_router(), request_id);
    fx.agent.tool_raise_approval(card).await;
    wait.await.unwrap_err()
}

// Mutation: answer the Away denial with `Decision::Denied` (the human text) in `deliver_answer`.
#[tokio::test]
async fn an_away_policy_denial_tells_the_caller_the_user_is_away_not_that_the_developer_denied() {
    let fx = away_fixture().await;

    let err = tool_result(&fx, host_card("r1", false)).await;

    assert_eq!(err, ToolError::new(DENIED, APPROVAL_DENIAL));
    steer_messages(&fx).await;
    fx.finish().await;
}

// Mutation: drop the `must_ask` arm of `away_decision`, so the card reads as a policy denial.
#[tokio::test]
async fn an_away_must_ask_decline_tells_the_caller_it_needs_the_developer() {
    let fx = away_fixture().await;

    let err = tool_result(&fx, host_card("r2", true)).await;

    assert_eq!(err.code, DENIED);
    assert_eq!(
        err.message,
        format!("Away mode: this needs the developer ({DELETE} Delete Session s1); declined.")
    );
    steer_messages(&fx).await;
    fx.finish().await;
}

// Mutation: apply `away_decision` to every answer, not only Away's.
#[tokio::test]
async fn a_human_denial_outside_away_still_says_the_developer_denied() {
    let fx = fixture(&[], &[]).await;
    enter_for_test(&fx.agent).await;
    leave_for_test(&fx.agent).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    let wait = approval_waiter(fx.agent.tool_router(), &approval::request_id("r3"));
    fx.agent.tool_raise_approval(host_card("r3", true)).await;

    fx.agent
        .answer_request(approval::request_id("r3"), json!({ "approve": false }))
        .await
        .unwrap();

    assert_eq!(
        wait.await.unwrap_err(),
        ToolError::new(DENIED, "the developer denied this action")
    );
    fx.finish().await;
}

async fn card_resolution(fx: &Fixture, request_id: &str) -> Option<Option<RequestResolution>> {
    use crate::omp::transcript::TranscriptItem;

    let state = fx.agent.state.lock().await;
    let found = state
        .transcript
        .items()
        .iter()
        .find_map(|item| match &**item {
            TranscriptItem::Request {
                request_id: id,
                resolved,
                ..
            } if id == request_id => Some(*resolved),
            _ => None,
        });
    found
}

// Mutation: return `Ok(false)` after `answer_approval` in `deliver_answer`, ignoring its result.
#[tokio::test]
async fn answering_a_host_card_whose_call_ended_is_request_gone_and_cancelled() {
    let fx = fixture(&[], &[]).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    fx.agent.tool_raise_approval(host_card("g1", false)).await;

    let err = fx
        .agent
        .answer_request_by_away(approval::request_id("g1"), json!({ "approve": false }))
        .await
        .unwrap_err();

    assert_eq!(err.code, "request-gone");
    assert!(fx.agent.pending_requests().await.is_empty());
    assert_eq!(
        card_resolution(&fx, &approval::request_id("g1")).await,
        Some(Some(RequestResolution::Cancelled))
    );
    fx.finish().await;
}

// Mutation: as above; Away then logs, notices and steers for a card nobody waits for.
#[tokio::test]
async fn away_leaves_no_entry_notice_or_steer_for_a_host_card_whose_call_ended() {
    let fx = away_fixture().await;

    fx.agent.tool_raise_approval(host_card("g2", true)).await;
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;

    assert!(fx.agent.pending_requests().await.is_empty());
    assert!(fx.notices().await.is_empty());
    assert_eq!(steer_count(&fx).await, 0);
    assert_eq!(
        card_resolution(&fx, &approval::request_id("g2")).await,
        Some(Some(RequestResolution::Cancelled))
    );
    fx.finish().await;
}

async fn steer_count(fx: &Fixture) -> usize {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .count()
}

const SIBLING: &str = "Start a new Conversation in Session ab12cd34 side";

/// The card a Conversation tool raises for a Sibling Session.
fn sibling_conversation_card(call_id: &str, tool: &str) -> PendingRequest {
    approval::session_card(
        call_id,
        tool,
        SIBLING.into(),
        vec![],
        needs_card(Relationship::Sibling, false),
    )
}

// Mutation: drop the `must_ask` arm of `away_decision`; the callers' own flag is pinned beside them.
#[tokio::test]
async fn away_declines_a_sibling_conversation_card_as_must_ask_for_new_and_switch() {
    for tool in ["refract_new_conversation", "refract_switch_conversation"] {
        let fx = away_fixture().await;
        let card = sibling_conversation_card("v1", tool);
        let reason = format!("Away mode: this needs the developer ({tool} {SIBLING}); declined.");
        assert_eq!(
            approval::away_decision(&card),
            Decision::DeclinedByAway(reason.clone())
        );

        let err = tool_result(&fx, card).await;

        assert_eq!(err, ToolError::new(DENIED, reason));
        assert_eq!(
            steer_messages(&fx).await,
            vec![json!(NEEDS_DEVELOPER_STEER)]
        );
        assert_eq!(
            fx.notices().await,
            vec![format!(
                "Automatic (Away mode): declined \"{tool} {SIBLING}\": it needs the developer."
            )]
        );
        assert!(fx.agent.pending_requests().await.is_empty());
        fx.finish().await;
    }
}

async fn until_steer_idle(fx: &Fixture) {
    for _ in 0..12_000 {
        if steer_idle(&fx.agent).await {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    panic!("the steer never settled");
}

// Mutation: rank `Kind::NeedsDeveloper` below `Kind::Denied` in `away.rs`.
#[tokio::test]
async fn a_must_ask_decline_raised_during_a_steer_is_the_one_sent_after_it() {
    let fx = fixture_with(Stub {
        gated: Some("prompt"),
        ..Stub::default()
    })
    .await;
    enter_for_test(&fx.agent).await;
    fx.agent.state.lock().await.status = SessionStatus::Working;
    raise(&fx, host_card("k1", false)).await;
    fx.until_rpc("prompt").await;

    raise(&fx, host_card("k2", true)).await;
    raise(&fx, host_card("k3", false)).await;
    fx.until_notices(3).await;
    fx.release().await;
    fx.until_rpc_count("prompt", 2).await;
    until_steer_idle(&fx).await;

    let prompts: Vec<Value> = fx
        .rpcs()
        .await
        .into_iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].clone())
        .collect();
    assert_eq!(
        prompts,
        vec![json!(DENIED_STEER), json!(NEEDS_DEVELOPER_STEER)]
    );
    fx.finish().await;
}
