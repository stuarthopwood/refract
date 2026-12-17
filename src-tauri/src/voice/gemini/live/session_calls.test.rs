use tokio::sync::Notify;

use super::*;
use crate::voice::gemini::live::clock::BoxFuture;
use crate::voice::gemini::live::delegate::{DelegateError, OnSent};

fn call(id: &str) -> Value {
    json!({ "toolCall": { "functionCalls": [{
        "id": id,
        "name": "ask_personal_agent",
        "args": { "request": "open the build" },
    }] } })
}

fn tool_responses(rig: &Rig) -> Vec<Value> {
    frames(&rig.sockets[0])
        .into_iter()
        .filter_map(|frame| {
            frame
                .get("toolResponse")
                .map(|response| response["functionResponses"][0].clone())
        })
        .collect()
}

/// Answers only after the test opens the gate, as a slow Personal Agent would.
struct Gated(Arc<Notify>);

impl Delegate for Gated {
    fn ask(
        &self,
        _request: String,
        on_sent: OnSent,
    ) -> BoxFuture<'_, Result<String, DelegateError>> {
        Box::pin(async move {
            on_sent("item-1".to_owned());
            self.0.notified().await;
            Ok("too late".to_owned())
        })
    }
}

#[tokio::test]
async fn a_call_that_panics_still_gets_one_error_response_and_the_session_goes_on() {
    let rig = rig_build(
        vec![FakeTransport::new()],
        None,
        false,
        Behaviour::Panic,
        None,
    );
    ready(&rig).await;
    push(&rig.sockets[0], call("call-3"));
    settle().await;

    let replies = tool_responses(&rig);
    assert_eq!(replies.len(), 1);
    assert_eq!(replies[0]["id"], "call-3");
    assert_eq!(replies[0]["name"], "ask_personal_agent");
    assert!(replies[0]["response"]["error"].is_string());
    assert!(rig.handle.is_active());
    assert!(rig.events.error().is_none());
}

#[tokio::test]
async fn a_stopped_personal_agent_ends_the_conversation_with_its_own_error_code() {
    let rig = rig_build(
        vec![FakeTransport::new()],
        None,
        false,
        Behaviour::AgentGone,
        None,
    );
    ready(&rig).await;
    push(&rig.sockets[0], call("call-4"));
    settle().await;

    assert_eq!(
        rig.events.error(),
        Some(("live_agent_gone".to_owned(), false))
    );
    assert_eq!(ended_count(&rig), 1);
    assert_eq!(rig.audio.stops(), 1);
    assert!(rig.sockets[0].closed_by_client());
    assert!(tool_responses(&rig).is_empty());
}

#[tokio::test]
async fn stopping_with_a_call_pending_discards_the_reply_that_arrives_afterwards() {
    let gate = Arc::new(Notify::new());
    let rig = rig_build(
        vec![FakeTransport::new()],
        None,
        false,
        Behaviour::Hang,
        Some(Arc::new(Gated(gate.clone()))),
    );
    ready(&rig).await;
    push(&rig.sockets[0], call("call-5"));
    settle().await;
    assert!(rig.events.all().contains(&LiveEvent::DelegateSent {
        session_id: "s1".to_owned(),
        message_id: "item-1".to_owned(),
    }));

    rig.handle.stop().await;
    let events_at_stop = rig.events.all().len();
    gate.notify_one();
    settle().await;

    assert!(tool_responses(&rig).is_empty());
    assert_eq!(rig.events.all().len(), events_at_stop);
    assert_eq!(rig.events.phases().last(), Some(&LivePhase::Ended));
    assert!(rig.events.error().is_none());
}

#[tokio::test(start_paused = true)]
async fn a_run_that_panics_still_marks_the_conversation_finished() {
    let panicking: TransportFactory = Arc::new(
        || -> BoxFuture<'static, Result<Box<dyn LiveTransport>, LiveFailure>> {
            panic!("transport factory bug")
        },
    );
    let rig = rig_with(vec![FakeTransport::new()], Some(panicking), false);
    settle().await;

    // The registry prunes a conversation by `is_active`, so a stuck `true` would block every later start.
    assert!(!rig.handle.is_active());
    tokio::time::timeout(std::time::Duration::from_secs(5), rig.handle.stop())
        .await
        .expect("stop must return after the run panicked");
}

#[tokio::test]
async fn a_tool_call_cancellation_answers_the_pending_call_without_waiting_for_the_agent() {
    let gate = Arc::new(Notify::new());
    let rig = rig_build(
        vec![FakeTransport::new()],
        None,
        false,
        Behaviour::Hang,
        Some(Arc::new(Gated(gate))),
    );
    ready(&rig).await;
    push(&rig.sockets[0], call("call-6"));
    settle().await;
    assert!(tool_responses(&rig).is_empty());

    push(
        &rig.sockets[0],
        json!({ "toolCallCancellation": { "ids": ["call-6"] } }),
    );
    settle().await;

    let replies = tool_responses(&rig);
    assert_eq!(replies.len(), 1);
    assert_eq!(replies[0]["id"], "call-6");
    assert_eq!(
        replies[0]["response"]["error"],
        "The request was cancelled."
    );
    assert!(replies[0]["response"].get("output").is_none());
    assert!(rig.handle.is_active());
}
