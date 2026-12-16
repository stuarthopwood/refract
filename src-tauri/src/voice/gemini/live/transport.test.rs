use super::*;

#[tokio::test]
async fn the_fake_records_sends_and_replays_frames_in_order() {
    let mut socket = FakeTransport::new();
    socket.send_text("one".into()).await.unwrap();
    socket.send_text("two".into()).await.unwrap();
    socket.push_text("a");
    socket.push_close(1011, "quota");
    assert_eq!(socket.sent(), vec!["one", "two"]);
    assert_eq!(socket.recv().await, Incoming::Text("a".into()));
    assert_eq!(
        socket.recv().await,
        Incoming::Closed(Some(CloseInfo {
            code: 1011,
            reason: "quota".into()
        }))
    );
}

#[tokio::test]
async fn a_waiting_recv_wakes_when_a_frame_arrives() {
    let mut socket = FakeTransport::new();
    let handle = socket.clone();
    let waiting = tokio::spawn(async move { socket.recv().await });
    tokio::task::yield_now().await;
    handle.push_drop();
    assert_eq!(waiting.await.unwrap(), Incoming::Closed(None));
}

#[tokio::test]
async fn close_is_visible_and_failed_sends_report_it() {
    let mut socket = FakeTransport::new();
    socket.fail_sends();
    assert_eq!(socket.send_text("x".into()).await, Err(SendFailed));
    assert!(!socket.closed_by_client());
    socket.close().await;
    assert!(socket.closed_by_client());
}
