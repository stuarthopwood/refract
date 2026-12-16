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

#[tokio::test]
async fn a_stop_with_a_device_that_never_releases_still_finishes_at_the_one_second_budget() {
    let rig = rig(1);
    rig.audio.hang_stop();
    ready(&rig).await;

    let clock_driver = async {
        settle().await;
        assert!(
            rig.handle.is_active(),
            "the hung device holds the stop open"
        );
        rig.clock.advance(Duration::from_millis(999));
        settle().await;
        assert!(rig.handle.is_active(), "still inside the budget");
        rig.clock.advance(Duration::from_millis(1));
        settle().await;
    };
    tokio::join!(rig.handle.stop(), clock_driver);

    assert!(!rig.handle.is_active());
    assert_eq!(rig.audio.stops(), 1);
    assert!(rig.sockets[0].closed_by_client());
    assert_eq!(ended_count(&rig), 1);
    assert!(rig.events.error().is_none());
}
