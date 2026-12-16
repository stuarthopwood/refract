use super::*;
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
