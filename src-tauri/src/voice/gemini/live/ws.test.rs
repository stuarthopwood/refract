use std::future::Future;
use std::sync::{Arc, Mutex};

use futures_util::{SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http;

use super::*;

const KEY: &str = "AIzaSyTEST-secret-key-123456";

type Served = WebSocketStream<TcpStream>;

#[derive(Debug, Clone)]
struct Seen {
    uri: String,
    key_header: Option<String>,
}

type SeenSlot = Arc<Mutex<Option<Seen>>>;

/// A one-connection loopback server; `refuse` answers the upgrade with that status and body.
async fn serve<F, Fut>(refuse: Option<(u16, String)>, script: F) -> (String, SeenSlot)
where
    F: FnOnce(Served) -> Fut + Send + 'static,
    Fut: Future<Output = ()> + Send,
{
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws/live", listener.local_addr().unwrap());
    let seen: SeenSlot = Arc::new(Mutex::new(None));
    let slot = seen.clone();
    // The handshake callback's signature is fixed by tungstenite, so its large `Err` cannot be boxed.
    #[allow(clippy::result_large_err)]
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let callback =
            move |request: &Request, response: Response| -> Result<Response, ErrorResponse> {
                *slot.lock().unwrap() = Some(Seen {
                    uri: request.uri().to_string(),
                    key_header: request
                        .headers()
                        .get("x-goog-api-key")
                        .and_then(|value| value.to_str().ok())
                        .map(str::to_owned),
                });
                match refuse {
                    Some((status, body)) => Err(http::Response::builder()
                        .status(status)
                        .body(Some(body))
                        .unwrap()),
                    None => Ok(response),
                }
            };
        if let Ok(socket) = tokio_tungstenite::accept_hdr_async(stream, callback).await {
            script(socket).await;
        }
    });
    (url, seen)
}

fn close_message(code: u16, reason: &str) -> Message {
    Message::Close(Some(CloseFrame {
        code: CloseCode::from(code),
        reason: reason.into(),
    }))
}

#[test]
fn the_live_url_is_the_bidi_endpoint_with_no_query() {
    assert!(LIVE_URL.starts_with("wss://generativelanguage.googleapis.com/ws/"));
    assert!(LIVE_URL.ends_with("GenerativeService.BidiGenerateContent"));
    assert!(!LIVE_URL.contains('?'));
}

#[tokio::test]
async fn the_upgrade_carries_the_key_header_and_never_puts_it_in_the_uri() {
    let (url, seen) = serve(None, |_socket| async {}).await;
    let _socket = WsTransport::connect(&url, KEY).await.unwrap();
    let seen = seen.lock().unwrap().clone().unwrap();
    assert_eq!(seen.key_header.as_deref(), Some(KEY));
    assert_eq!(seen.uri, "/ws/live");
    assert!(!seen.uri.contains(KEY));
}

#[tokio::test]
async fn text_frames_round_trip() {
    let (url, _) = serve(None, |mut socket: Served| async move {
        while let Some(Ok(message)) = socket.next().await {
            if let Message::Text(text) = message {
                socket
                    .send(Message::text(format!("echo:{text}")))
                    .await
                    .unwrap();
            }
        }
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    transport.send_text("{\"a\":1}".into()).await.unwrap();
    assert_eq!(
        transport.recv().await,
        Incoming::Text("echo:{\"a\":1}".into())
    );
}

#[tokio::test]
async fn utf8_binary_frames_arrive_as_text_and_pings_are_skipped() {
    let (url, _) = serve(None, |mut socket: Served| async move {
        socket.send(Message::Ping(Vec::new().into())).await.unwrap();
        socket
            .send(Message::binary(b"{\"setupComplete\":{}}".to_vec()))
            .await
            .unwrap();
        while socket.next().await.is_some() {}
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    assert_eq!(
        transport.recv().await,
        Incoming::Text("{\"setupComplete\":{}}".into())
    );
}

#[tokio::test]
async fn the_server_close_code_and_reason_surface() {
    for (code, reason) in [(1007, "invalid voice"), (1008, "API key not valid")] {
        let (url, _) = serve(None, move |mut socket: Served| async move {
            socket.send(close_message(code, reason)).await.unwrap();
            while socket.next().await.is_some() {}
        })
        .await;
        let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
        let expected = Incoming::Closed(Some(CloseInfo {
            code,
            reason: reason.to_owned(),
        }));
        assert_eq!(transport.recv().await, expected);
        assert_eq!(transport.recv().await, expected);
    }
}

#[tokio::test]
async fn a_close_reason_naming_the_key_arrives_with_it_replaced() {
    let reason = format!("Duplicate session {KEY}");
    let (url, _) = serve(None, move |mut socket: Served| async move {
        socket.send(close_message(1008, &reason)).await.unwrap();
        while socket.next().await.is_some() {}
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    assert_eq!(
        transport.recv().await,
        Incoming::Closed(Some(CloseInfo {
            code: 1008,
            reason: "Duplicate session <redacted>".to_owned(),
        }))
    );
}

#[tokio::test]
async fn a_close_frame_with_no_status_reads_as_1005() {
    let (url, _) = serve(None, |mut socket: Served| async move {
        socket.send(Message::Close(None)).await.unwrap();
        while socket.next().await.is_some() {}
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    assert_eq!(
        transport.recv().await,
        Incoming::Closed(Some(CloseInfo {
            code: 1005,
            reason: String::new()
        }))
    );
}

#[tokio::test]
async fn a_drop_with_no_close_frame_is_closed_without_info() {
    let (url, _) = serve(None, |socket: Served| async move {
        drop(socket);
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    assert_eq!(transport.recv().await, Incoming::Closed(None));
}

#[tokio::test]
async fn close_sends_a_normal_close_and_leaves_the_socket_closed() {
    let (sent, received) = oneshot::channel();
    let (url, _) = serve(None, move |mut socket: Served| async move {
        let mut sent = Some(sent);
        while let Some(Ok(message)) = socket.next().await {
            if let Message::Close(frame) = message {
                if let Some(sent) = sent.take() {
                    let _ = sent.send(frame.map(|frame| u16::from(frame.code)));
                }
            }
        }
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    transport.close().await;
    assert_eq!(received.await.unwrap(), Some(1000));
    assert_eq!(transport.recv().await, Incoming::Closed(None));
    assert_eq!(transport.send_text("late".into()).await, Err(SendFailed));
}

#[tokio::test]
async fn a_refused_upgrade_reports_its_status_with_the_key_scrubbed() {
    let body = format!("{{\"error\":\"API key {KEY} is not valid\"}}");
    let (url, _) = serve(Some((401, body)), |_socket| async {}).await;
    let error = WsTransport::connect(&url, KEY).await.err().unwrap();
    assert_eq!(
        error.failure(),
        &TransportFailure::Http {
            status: 401,
            body: "{\"error\":\"API key <redacted> is not valid\"}".into()
        }
    );
    for text in [error.to_string(), format!("{error:?}")] {
        assert!(text.contains("401"));
        assert!(!text.contains(KEY));
    }
}

#[tokio::test]
async fn an_unreachable_server_is_a_network_failure_with_no_key_in_the_text() {
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap().port()
    };
    let error = WsTransport::connect(&format!("ws://127.0.0.1:{port}/ws/live"), KEY)
        .await
        .err()
        .unwrap();
    assert_eq!(error.failure(), &TransportFailure::Network);
    for text in [error.to_string(), format!("{error:?}")] {
        assert!(!text.contains(KEY));
        assert!(!text.contains("127.0.0.1"));
    }
}

#[tokio::test]
async fn a_key_that_cannot_be_a_header_value_fails_without_echoing_it() {
    let bad_key = "bad\nkey-AIza";
    let error = WsTransport::connect("ws://127.0.0.1:1/ws/live", bad_key)
        .await
        .err()
        .unwrap();
    assert!(matches!(
        error.failure(),
        TransportFailure::Http { status: 401, .. }
    ));
    for text in [error.to_string(), format!("{error:?}")] {
        assert!(!text.contains("AIza"));
    }
}

#[tokio::test]
async fn a_message_over_the_size_cap_ends_the_socket_and_a_smaller_one_arrives() {
    let (url, _) = serve(None, |mut socket: Served| async move {
        socket
            .send(Message::text("a".repeat(MAX_INCOMING_BYTES / 2)))
            .await
            .unwrap();
        let _ = socket
            .send(Message::text("b".repeat(MAX_INCOMING_BYTES + 1)))
            .await;
        while socket.next().await.is_some() {}
    })
    .await;
    let mut transport = WsTransport::connect(&url, KEY).await.unwrap();
    assert!(matches!(
        transport.recv().await,
        Incoming::Text(text) if text.len() == MAX_INCOMING_BYTES / 2
    ));
    assert_eq!(transport.recv().await, Incoming::Closed(None));
}

#[tokio::test]
async fn a_malformed_url_is_a_network_failure() {
    let error = WsTransport::connect("not a url", KEY).await.err().unwrap();
    assert_eq!(error.failure(), &TransportFailure::Network);
}

#[test]
fn scrub_replaces_a_key_inside_a_url() {
    let text = format!("failed wss://host/ws?key={KEY}&alt=sse");
    assert_eq!(
        scrub_key(text, KEY),
        "failed wss://host/ws?key=<redacted>&alt=sse"
    );
}

#[test]
fn scrub_leaves_text_alone_for_an_empty_key() {
    assert_eq!(scrub_key("nothing to hide".into(), ""), "nothing to hide");
}

#[test]
fn scrub_replaces_the_percent_encoded_key_and_the_raw_one() {
    let key = "AIza+te/st=key-123456";
    let text = "wss://h/ws?key=AIza%2Bte%2Fst%3Dkey-123456 and AIza+te/st=key-123456";
    assert_eq!(
        scrub_key(text.into(), key),
        "wss://h/ws?key=<redacted> and <redacted>"
    );
}

#[test]
fn scrub_replaces_a_key_cut_short_at_the_end_of_the_text() {
    assert_eq!(
        scrub_key("Duplicate session AIzaSyTEST-sec".into(), KEY),
        "Duplicate session <redacted>"
    );
    let key = "AIza+te/st=key-123456";
    assert_eq!(
        scrub_key("key=AIza%2Bte%2Fst%3Dk".into(), key),
        "key=<redacted>"
    );
}

#[test]
fn scrub_keeps_short_or_unrelated_tails() {
    for text in [
        "ends with AIzaSyT",
        "ends with AIzaSyTEST-xyz",
        "AIzaSyTEST-sec then more",
    ] {
        assert_eq!(scrub_key(text.into(), KEY), text);
    }
}

#[test]
fn scrub_replaces_a_cut_tail_of_exactly_the_minimum_length() {
    assert_eq!(scrub_key("ends AIzaSyTE".into(), KEY), "ends <redacted>");
}

#[test]
fn scrub_replaces_a_cut_tail_that_follows_multibyte_text() {
    assert_eq!(
        scrub_key("é reason AIzaSyTEST-sec".into(), KEY),
        "é reason <redacted>"
    );
}

#[test]
fn scrub_replaces_the_percent_encoded_key_in_lowercase_hex() {
    let key = "AIza+te/st=key-123456";
    let text = "key=AIza%2bte%2fst%3dkey-123456 and AIza%2bte%2fst%3dk";
    assert_eq!(scrub_key(text.into(), key), "key=<redacted> and <redacted>");
}

#[test]
fn percent_encode_keeps_unreserved_and_escapes_the_rest_as_utf8_bytes() {
    assert_eq!(
        percent_encode("a+b/c=d-._~ é"),
        "a%2Bb%2Fc%3Dd-._~%20%C3%A9"
    );
}
