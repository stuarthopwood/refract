// The socket seam: the session talks to Gemini only through `LiveTransport`, so every behaviour is
// testable with `FakeTransport` and no network.
use super::clock::BoxFuture;

/// A close frame; `code` is the WebSocket close code Gemini sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CloseInfo {
    pub code: u16,
    pub reason: String,
}

/// What the socket produced next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Incoming {
    /// A text (or UTF-8 binary) frame holding one JSON message.
    Text(String),
    /// The socket closed; `None` when it dropped with no close frame (code 1006).
    Closed(Option<CloseInfo>),
}

/// The socket could not take a frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendFailed;

/// One open Live socket.
pub trait LiveTransport: Send + Sync {
    /// Sends one JSON text frame.
    fn send_text(&mut self, text: String) -> BoxFuture<'_, Result<(), SendFailed>>;
    /// Waits for the next frame or the close. A close reason arrives with the API key already
    /// replaced, because the session never holds the key.
    fn recv(&mut self) -> BoxFuture<'_, Incoming>;
    /// Closes the socket and waits until it reports closed.
    fn close(&mut self) -> BoxFuture<'_, ()>;
}

#[cfg(test)]
pub use fake::FakeTransport;

#[cfg(test)]
mod fake {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use tokio::sync::Notify;

    use super::{BoxFuture, CloseInfo, Incoming, LiveTransport, SendFailed};

    #[derive(Default)]
    struct State {
        sent: Vec<String>,
        incoming: VecDeque<Incoming>,
        closed_by_client: bool,
        fail_sends: bool,
    }

    /// A scripted socket; clones share one state so a test keeps a handle after the session owns it.
    #[derive(Clone, Default)]
    pub struct FakeTransport {
        state: Arc<Mutex<State>>,
        wake: Arc<Notify>,
        key: Option<String>,
    }

    impl FakeTransport {
        /// An open socket with nothing queued.
        pub fn new() -> Self {
            Self::default()
        }

        /// A socket that, like the production one, replaces `key` in every close reason it queues.
        pub fn holding_key(key: &str) -> Self {
            Self {
                key: Some(key.to_owned()),
                ..Self::default()
            }
        }

        /// Queues a server text frame.
        pub fn push_text(&self, text: &str) {
            self.state
                .lock()
                .unwrap()
                .incoming
                .push_back(Incoming::Text(text.to_owned()));
            self.wake.notify_one();
        }

        /// Queues the server's close.
        pub fn push_close(&self, code: u16, reason: &str) {
            self.state
                .lock()
                .unwrap()
                .incoming
                .push_back(Incoming::Closed(Some(CloseInfo {
                    code,
                    reason: match &self.key {
                        Some(key) => super::super::ws::scrub_key(reason.to_owned(), key),
                        None => reason.to_owned(),
                    },
                })));
            self.wake.notify_one();
        }

        /// Queues a drop with no close frame.
        pub fn push_drop(&self) {
            self.state
                .lock()
                .unwrap()
                .incoming
                .push_back(Incoming::Closed(None));
            self.wake.notify_one();
        }

        /// Makes every later send fail.
        pub fn fail_sends(&self) {
            self.state.lock().unwrap().fail_sends = true;
        }

        /// Every frame the client sent, in order.
        pub fn sent(&self) -> Vec<String> {
            self.state.lock().unwrap().sent.clone()
        }

        /// Whether the client called `close`.
        pub fn closed_by_client(&self) -> bool {
            self.state.lock().unwrap().closed_by_client
        }
    }

    impl LiveTransport for FakeTransport {
        fn send_text(&mut self, text: String) -> BoxFuture<'_, Result<(), SendFailed>> {
            Box::pin(async move {
                let mut state = self.state.lock().unwrap();
                if state.fail_sends {
                    return Err(SendFailed);
                }
                state.sent.push(text);
                Ok(())
            })
        }

        fn recv(&mut self) -> BoxFuture<'_, Incoming> {
            Box::pin(async move {
                loop {
                    if let Some(next) = self.state.lock().unwrap().incoming.pop_front() {
                        return next;
                    }
                    self.wake.notified().await;
                }
            })
        }

        fn close(&mut self) -> BoxFuture<'_, ()> {
            Box::pin(async move {
                self.state.lock().unwrap().closed_by_client = true;
            })
        }
    }
}

#[cfg(test)]
#[path = "transport.test.rs"]
mod tests;
