// The settled-turn flow of the automatic handoff (#2670): the grace boundary, the notice once, the tool
// request, the spawned run, the stop wait, and what a new Conversation keeps.
use std::time::Duration;

use serde_json::{json, Value};

use crate::agent_tools::handoff_tool::refusal;
use crate::checklist::store::LiveSession;
use crate::checklist::test_support::{checklist, item};
use crate::events::goal::payloads_for_test;
use crate::omp::transcript::{SubagentStatus, TranscriptItem};
use crate::session::agent::pause_subagents::fixture::{fixture, fixture_with, Fixture, Stub};
use crate::session::agent::start_with_message::FirstMessage;
use crate::session::agent::SessionStatus;
use crate::session::auto_handoff_run::HandoffSteps;
use crate::session::token_guard::{
    current_conversation_id, on_conversation_reset, on_history_loaded,
};
use crate::session::{goal, working_mode};

use super::super::auto_handoff_steps::AgentHandoffSteps;

const EVENT: &str = "token-guard:auto-handoff";

fn history(calls: usize) -> Vec<Value> {
    (0..calls).map(|_| json!({ "role": "assistant" })).collect()
}

fn phases(fx: &Fixture) -> Vec<Value> {
    payloads_for_test(fx.agent.session_id(), EVENT)
}

fn count(fx: &Fixture, phase: &str) -> usize {
    phases(fx).iter().filter(|p| p["phase"] == phase).count()
}

/// The run is spawned off the settle, so its events arrive a moment later.
async fn until_phase(fx: &Fixture, phase: &str) -> Value {
    for _ in 0..200 {
        if let Some(found) = phases(fx).into_iter().find(|p| p["phase"] == phase) {
            return found;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("no {phase} event: {:?}", phases(fx));
}

#[tokio::test]
async fn the_forced_handoff_is_due_exactly_one_grace_after_the_notice() {
    for base in [500usize, 540] {
        let fx = fixture(&[], &[]).await;
        on_conversation_reset(&fx.agent, Some(&history(base))).await;
        assert!(!fx.agent.on_auto_handoff_settle().await);
        assert_eq!(count(&fx, "notified"), 1, "notified at {base}");

        on_history_loaded(&fx.agent, &history(base + 99)).await;
        assert!(!fx.agent.on_auto_handoff_settle().await, "{base}+99");
        assert_eq!(count(&fx, "started"), 0, "{base}+99");

        on_history_loaded(&fx.agent, &history(base + 100)).await;
        assert!(fx.agent.on_auto_handoff_settle().await, "{base}+100");
        let started = until_phase(&fx, "started").await;
        assert_eq!(started["forced"], true);
        assert_eq!(started["sessionId"], fx.agent.session_id());
        assert_eq!(
            started["conversationId"],
            current_conversation_id(&fx.agent).await
        );
        fx.finish().await;
    }
}

#[tokio::test]
async fn the_notice_and_its_event_happen_once_across_two_settles() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;

    fx.agent.on_auto_handoff_settle().await;
    fx.agent.on_auto_handoff_settle().await;

    assert_eq!(fx.agent.state.lock().await.pending_agent_notice.len(), 1);
    let notified: Vec<Value> = phases(&fx)
        .into_iter()
        .filter(|p| p["phase"] == "notified")
        .collect();
    assert_eq!(notified.len(), 1, "{notified:?}");
    assert_eq!(notified[0]["sessionId"], fx.agent.session_id());
    assert_eq!(
        notified[0]["conversationId"],
        current_conversation_id(&fx.agent).await
    );
    assert_eq!(notified[0]["forced"], false);
    fx.finish().await;
}

#[tokio::test]
async fn an_accepted_tool_call_starts_an_unforced_run_at_the_next_quiet_settle() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;

    let accepted = tokio::time::timeout(
        Duration::from_secs(2),
        fx.agent
            .request_handoff_by_tool("my summary".into(), refusal),
    )
    .await
    .expect("the tool call must not block");
    assert!(accepted.is_ok());
    assert_eq!(count(&fx, "started"), 0, "never mid-turn");

    assert!(fx.agent.on_auto_handoff_settle().await);

    let started = until_phase(&fx, "started").await;
    assert_eq!(started["forced"], false);
    assert_eq!(count(&fx, "notified"), 0);
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_is_refused_before_the_threshold_with_the_reason() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(499))).await;

    let err = fx
        .agent
        .request_handoff_by_tool("my summary".into(), refusal)
        .await
        .unwrap_err();

    assert!(err.contains("500"), "{err}");
    assert!(!fx.agent.on_auto_handoff_settle().await);
    fx.finish().await;
}

#[tokio::test]
async fn the_tool_is_refused_once_the_setting_is_turned_off() {
    let fx = fixture(&[], &[]).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;
    fx.agent
        .settings
        .lock()
        .await
        .set_auto_handoff(false)
        .await
        .unwrap();

    let err = fx
        .agent
        .request_handoff_by_tool("my summary".into(), refusal)
        .await
        .unwrap_err();

    assert!(err.contains("Automatic handoff is off"), "{err}");
    fx.finish().await;
}

#[tokio::test]
async fn the_settle_returns_while_the_run_is_still_writing_its_summary() {
    let fx = fixture_with(Stub {
        gated: Some("prompt"),
        ..Stub::default()
    })
    .await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    on_conversation_reset(&fx.agent, Some(&history(540))).await;
    fx.agent.on_auto_handoff_settle().await;
    on_history_loaded(&fx.agent, &history(640)).await;

    let owns_settle =
        tokio::time::timeout(Duration::from_secs(2), fx.agent.on_auto_handoff_settle())
            .await
            .expect("the settle must not await the run");

    assert!(owns_settle);
    until_phase(&fx, "started").await;
    assert_eq!(
        count(&fx, "done") + count(&fx, "failed"),
        0,
        "{:?}",
        phases(&fx)
    );
    fx.release().await;
    fx.finish().await;
}

#[tokio::test]
async fn a_summary_the_agent_handed_in_is_the_summary_and_none_is_asked_for() {
    let fx = fixture(&[], &[]).await;
    fx.agent.auto_handoff().lock().unwrap().handed_summary = Some("agent summary".into());
    let steps = AgentHandoffSteps::new(fx.agent.clone(), "c1".into());

    let summary = steps.write_summary(false).await.unwrap();

    assert_eq!(summary, "agent summary");
    assert!(!fx.rpc_types().await.iter().any(|t| t == "prompt"));
    fx.finish().await;
}

#[tokio::test]
async fn the_stop_waits_for_the_process_to_be_gone_and_for_stopped() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    let agent = fx.agent.clone();
    let stopping = tokio::spawn(async move { agent.stop_own_process_for_handoff().await });

    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(!stopping.is_finished(), "the process is still registered");

    fx.agent.state.lock().await.process = None;
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(!stopping.is_finished(), "a gone process is not yet Stopped");

    fx.agent
        .set_status(SessionStatus::Stopped, None, None)
        .await;
    let result = tokio::time::timeout(Duration::from_secs(3), stopping)
        .await
        .expect("returns once Stopped lands")
        .unwrap();
    assert!(result.is_ok());
}

#[tokio::test]
async fn the_stop_errors_when_stopped_never_arrives() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;

    let err = fx.agent.stop_own_process_for_handoff().await.unwrap_err();

    assert_eq!(err.code, "handoff-stop-timeout");
}

#[tokio::test]
async fn running_subagents_settle_as_stopped_not_crashed_when_the_handoff_stops_the_process() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    {
        let mut state = fx.agent.state.lock().await;
        state.transcript.apply_frame(
            &json!({ "type": "tool_execution_start", "toolCallId": "call-1", "toolName": "task",
                "args": { "tasks": [{ "name": "ImplA", "task": "do a" }] } }),
            false,
        );
        state.transcript.apply_frame(
            &json!({ "type": "tool_execution_end", "toolCallId": "call-1", "toolName": "task",
                "isError": false, "result": { "content": [], "details": {
                    "progress": [{ "id": "job-0", "status": "running" }] } } }),
            false,
        );
    }
    let proc = fx.agent.state.lock().await.process.clone().unwrap();
    let agent = fx.agent.clone();
    let stopping = tokio::spawn(async move { agent.stop_own_process_for_handoff().await });
    while !fx.agent.stop_requested().await {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }

    fx.agent.handle_exit(&proc, None, true).await;

    let result = tokio::time::timeout(Duration::from_secs(3), stopping)
        .await
        .expect("returns once Stopped lands")
        .unwrap();
    assert!(result.is_ok());
    let state = fx.agent.state.lock().await;
    let statuses: Vec<SubagentStatus> = state
        .transcript
        .items()
        .iter()
        .filter_map(|item| match item.as_ref() {
            TranscriptItem::Subagent { status, .. } => Some(*status),
            _ => None,
        })
        .collect();
    assert_eq!(statuses, [SubagentStatus::Cancelled]);
}

#[tokio::test]
async fn away_survives_the_requested_stop_of_a_handoff() {
    let fx = fixture(&[], &[]).await;
    working_mode::away::enter_for_test(&fx.agent).await;

    working_mode::on_exit(&fx.agent, true).await;

    assert!(working_mode::is_away(&fx.agent).await);
    fx.finish().await;
}

#[tokio::test]
async fn plan_mode_survives_the_requested_stop_of_a_handoff() {
    let fx = fixture(&[], &[]).await;
    working_mode::set_launched_plan_for_test(&fx.agent, true).await;

    working_mode::on_exit(&fx.agent, true).await;

    assert!(working_mode::is_plan(&fx.agent).await);
    fx.finish().await;
}

#[tokio::test]
async fn the_checklist_survives_a_new_conversation() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    let live = LiveSession::check(fx.agent.session_id(), |_| true, |_| false).unwrap();
    fx.manager
        .checklists()
        .apply(&live, |file| {
            file.active = Some(checklist(vec![item("i1")]));
            Ok(())
        })
        .await
        .unwrap();

    fx.agent
        .start_conversation_then_send(FirstMessage {
            text: "summary\n\ncontinue".into(),
            handoff_note: false,
        })
        .await
        .unwrap_or_else(|e| panic!("{}", e.error));

    let kept = fx
        .manager
        .checklists()
        .apply(&live, |file| Ok(file.active.clone()))
        .await
        .unwrap();
    assert_eq!(kept.unwrap().items[0].id, "i1");
    fx.finish().await;
}

/// RED (spec 154 FR-009): omp clears its goal on `new_session` and Refract keeps none of its own, so
/// nothing puts the goal back in the new Conversation.
#[tokio::test]
async fn the_goal_is_recreated_in_the_new_conversation() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    let frame = json!({ "type": "goal_updated", "goal": {
        "id": "g1", "objective": "count to ten", "status": "active", "tokensUsed": 7 } });
    goal::on_frame(&fx.agent, "goal_updated", &frame).await;

    fx.agent
        .start_conversation_then_send(FirstMessage {
            text: "summary\n\ncontinue".into(),
            handoff_note: false,
        })
        .await
        .unwrap_or_else(|e| panic!("{}", e.error));

    let rpcs = fx.rpcs().await;
    assert!(rpcs.iter().any(|c| c["type"] == "new_session"), "{rpcs:?}");
    let recreated = rpcs
        .iter()
        .any(|c| c["type"] == "goal" && c["objective"] == "count to ten");
    assert!(recreated, "the goal was not carried over: {rpcs:?}");
    fx.finish().await;
}

async fn prompt_messages(fx: &Fixture) -> Vec<String> {
    fx.rpcs()
        .await
        .iter()
        .filter(|cmd| cmd["type"] == "prompt")
        .map(|cmd| cmd["message"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn a_manual_hand_off_starts_the_new_conversation_in_place_and_never_stops_the_process() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    let agent = fx.agent.clone();
    let handing_off = tokio::spawn(async move { agent.hand_off().await });
    fx.until_rpc("prompt").await;

    fx.agent
        .handle_frame(json!({ "type": "agent_start" }))
        .await;
    fx.agent
        .handle_frame(json!({ "type": "message_end", "message": {
            "role": "assistant", "content": "the summary" } }))
        .await;
    fx.agent
        .handle_frame(json!({ "type": "session_settled" }))
        .await;

    let result = tokio::time::timeout(Duration::from_secs(5), handing_off)
        .await
        .expect("the manual handoff finishes")
        .unwrap();
    assert!(result.is_ok(), "{result:?}");
    assert!(fx.rpc_types().await.iter().any(|t| t == "new_session"));
    let prompts = prompt_messages(&fx).await;
    assert_eq!(
        prompts.last().unwrap(),
        "Continuing from a previous conversation. Handoff summary:\n\nthe summary"
    );
    let proc = fx.agent.state.lock().await.process.clone();
    assert!(proc.is_some(), "the manual path keeps the process");
    assert!(!fx.agent.stop_requested().await);
    assert_ne!(fx.agent.status().await, SessionStatus::Stopped);
    fx.finish().await;
}

#[tokio::test]
async fn the_notice_queued_at_a_settle_rides_on_the_next_prompt() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    on_conversation_reset(&fx.agent, Some(&history(500))).await;
    fx.agent.on_auto_handoff_settle().await;

    fx.agent
        .send("next question".into(), None)
        .await
        .unwrap();

    let prompts = prompt_messages(&fx).await;
    assert_eq!(prompts.len(), 1);
    assert!(prompts[0].starts_with("[Refract] Long conversation:"), "{prompts:?}");
    assert!(prompts[0].ends_with("next question"), "{prompts:?}");
    assert!(fx.agent.state.lock().await.pending_agent_notice.is_empty());
    fx.finish().await;
}

/// RED (director ruling): a Session that is idle past the threshold with no settle since, as after
/// reopening a long Conversation, hears the notice on its next prompt. The notice is queued only at
/// a settle, so that first prompt goes out without it.
#[tokio::test]
async fn an_idle_session_already_past_the_threshold_hears_the_notice_on_its_next_prompt() {
    let fx = fixture(&[], &[]).await;
    fx.agent.set_status(SessionStatus::Idle, None, None).await;
    on_history_loaded(&fx.agent, &history(520)).await;

    fx.agent
        .send("next question".into(), None)
        .await
        .unwrap();

    let prompts = prompt_messages(&fx).await;
    assert_eq!(prompts.len(), 1);
    assert!(
        prompts[0].contains("Long conversation:"),
        "the prompt carried no notice: {prompts:?}"
    );
    fx.finish().await;
}
