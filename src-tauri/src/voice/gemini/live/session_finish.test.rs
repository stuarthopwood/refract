use super::*;
use crate::voice::gemini::errors::TransportFailure;
use crate::voice::gemini::live::errors::upgrade_failure;
use crate::voice::gemini::live::session_loop::CLOSE_BUDGET;
use crate::voice::gemini::live::transport::{Incoming, SendFailed};

/// A socket whose close never completes, like a peer that stopped answering the close handshake.
struct HangingClose(FakeTransport);

impl LiveTransport for HangingClose {
    fn send_text(&mut self, text: String) -> BoxFuture<'_, Result<(), SendFailed>> {
        self.0.send_text(text)
    }

    fn recv(&mut self) -> BoxFuture<'_, Incoming> {
        self.0.recv()
    }

    fn close(&mut self) -> BoxFuture<'_, ()> {
        Box::pin(std::future::pending())
    }
}

#[tokio::test]
async fn a_socket_that_never_closes_cannot_keep_the_session_open_past_the_close_budget() {
    let socket = FakeTransport::new();
    let handed_out = socket.clone();
    let hanging: TransportFactory = Arc::new(move || {
        let socket = handed_out.clone();
        Box::pin(async move { Ok(Box::new(HangingClose(socket)) as Box<dyn LiveTransport>) })
    });
    let rig = rig_with(vec![socket], Some(hanging), false);
    ready(&rig).await;

    let mut stop = Box::pin(rig.handle.stop());
    tokio::select! {
        () = &mut stop => panic!("the session ended before the close budget"),
        () = settle() => {}
    }
    // The device is released first and is not held up by the unresponsive socket.
    assert_eq!(rig.audio.stops(), 1);
    assert!(!rig.audio.is_capturing());
    assert_eq!(ended_count(&rig), 0);

    rig.clock.advance(CLOSE_BUDGET);
    tokio::select! {
        () = &mut stop => {}
        () = settle() => panic!("the session outlived the close budget"),
    }
    assert_eq!(ended_count(&rig), 1);
    assert!(rig.events.error().is_none());
}

/// The model, status and reason of the one error event.
fn error_detail(rig: &Rig) -> (Option<String>, Option<u16>, Option<String>) {
    rig.events
        .all()
        .into_iter()
        .find_map(|event| match event {
            LiveEvent::Error {
                model,
                status,
                reason,
                ..
            } => Some((model, status, reason)),
            _ => None,
        })
        .expect("an error event")
}

#[tokio::test]
async fn each_close_failure_names_the_model_and_close_code_and_releases_everything() {
    let cases: [(u16, String, Option<&str>); 3] = [
        (
            1008,
            format!("Duplicate session {KEY}"),
            Some("Duplicate session <redacted>"),
        ),
        (1007, "voice not found".to_owned(), Some("voice not found")),
        (
            1003,
            "unsupported data".to_owned(),
            Some("unsupported data"),
        ),
    ];
    for (code, reason, expected_reason) in cases {
        let rig = rig(1);
        ready(&rig).await;
        rig.sockets[0].push_close(code, &reason);
        settle().await;

        let (model, status, shown_reason) = error_detail(&rig);
        assert_eq!(model.as_deref(), Some("gemini-live-test"), "close {code}");
        assert_eq!(status, Some(code), "close {code}");
        assert_eq!(shown_reason.as_deref(), expected_reason, "close {code}");
        assert_eq!(rig.audio.stops(), 1, "close {code}");
        assert!(!rig.audio.is_capturing(), "close {code}");
        assert_eq!(ended_count(&rig), 1, "close {code}");
        assert!(
            !format!("{:?}", rig.events.all()).contains(KEY),
            "close {code}"
        );
    }
}

#[tokio::test]
async fn an_upgrade_refusal_names_its_status_and_never_echoes_the_key_url_or_body() {
    let body = format!(
        r#"{{"error":{{"message":"API key {KEY} is not valid, see https://ai.google.dev/x"}}}}"#
    );
    let failing: TransportFactory = Arc::new(move || {
        let failure = TransportFailure::Http {
            status: 400,
            body: body.clone(),
        };
        Box::pin(async move { Err(upgrade_failure(&failure, KEY)) })
    });
    let rig = rig_with(vec![FakeTransport::new()], Some(failing), false);
    settle().await;

    let (model, status, reason) = error_detail(&rig);
    assert_eq!(model.as_deref(), Some("gemini-live-test"));
    assert_eq!(status, Some(400));
    assert_eq!(
        reason.as_deref(),
        Some("API key <redacted> is not valid, see")
    );
    let everything = format!("{:?}", rig.events.all());
    assert!(!everything.contains(KEY));
    assert!(!everything.contains("ai.google.dev"));
    assert_eq!(rig.audio.stops(), 1);
    assert_eq!(ended_count(&rig), 1);
}

#[tokio::test]
async fn a_failure_before_any_request_names_no_model_status_or_reason() {
    let failing: TransportFactory =
        Arc::new(|| Box::pin(async { Err(LiveFailure::missing_key()) }));
    let rig = rig_with(vec![FakeTransport::new()], Some(failing), false);
    settle().await;

    assert_eq!(error_detail(&rig), (None, None, None));
    assert_eq!(rig.audio.stops(), 1);
    assert_eq!(ended_count(&rig), 1);
}
