// The production `LiveTransport`: a `tokio-tungstenite` client for Gemini's `BidiGenerateContent`.
// The key travels only in the `x-goog-api-key` upgrade header, never in the URL, and no error here
// carries it.
use std::fmt;
use std::fmt::Write as _;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{connect_async_with_config, MaybeTlsStream, WebSocketStream};
use zeroize::Zeroize;

use super::super::errors::TransportFailure;
use super::clock::BoxFuture;
use super::transport::{CloseInfo, Incoming, LiveTransport, SendFailed};

/// Gemini's Live endpoint; the key is added as a header, never here.
pub const LIVE_URL: &str = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

const KEY_HEADER: &str = "x-goog-api-key";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const CLOSE_WAIT: Duration = Duration::from_secs(2);
/// RFC 6455: a close frame with no status code reads as 1005.
const NO_STATUS_CODE: u16 = 1005;
const REDACTED: &str = "<redacted>";
/// Shortest key prefix treated as a cut-off key: shorter tails are likely ordinary words.
const MIN_KEY_FRAGMENT: usize = 8;

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Largest message or frame accepted: a peer cannot make one read allocate without bound.
pub(crate) const MAX_INCOMING_BYTES: usize = 1 << 20;

fn socket_config() -> WebSocketConfig {
    WebSocketConfig::default()
        .max_message_size(Some(MAX_INCOMING_BYTES))
        .max_frame_size(Some(MAX_INCOMING_BYTES))
}

/// The upgrade did not produce a socket. Its text is fixed wording plus an HTTP status, so it can
/// never hold the key, the URL or a raw library message.
#[derive(Clone, PartialEq, Eq)]
pub struct ConnectError {
    failure: TransportFailure,
}

impl ConnectError {
    /// The failure for `errors::upgrade_failure`, whose body text is already scrubbed of the key.
    pub fn failure(&self) -> &TransportFailure {
        &self.failure
    }

    fn http(status: u16, body: &[u8], key: &str) -> Self {
        let body = scrub_key(String::from_utf8_lossy(body).into_owned(), key);
        Self {
            failure: TransportFailure::Http { status, body },
        }
    }

    fn network() -> Self {
        Self {
            failure: TransportFailure::Network,
        }
    }
}

/// `text` with the key replaced wherever it appears: raw, percent-encoded in any hex case, or
/// cut short at the end by the close-reason byte limit.
pub(super) fn scrub_key(mut text: String, key: &str) -> String {
    if key.is_empty() {
        return text;
    }
    let encoded = percent_encode(key);
    let forms = [encoded.as_str(), key];
    for form in forms {
        replace_form(&mut text, form);
    }
    for form in forms {
        redact_cut_tail(&mut text, form);
    }
    text
}

/// Whether `candidate` is a prefix of `form`; the hex digits after a `%` match in either case.
fn is_form_prefix(candidate: &[u8], form: &[u8]) -> bool {
    candidate.len() <= form.len()
        && candidate
            .iter()
            .zip(form)
            .enumerate()
            .all(|(index, (got, want))| {
                let is_hex = form[..index].iter().rev().take(2).any(|byte| *byte == b'%');
                if is_hex {
                    got.eq_ignore_ascii_case(want)
                } else {
                    got == want
                }
            })
}

fn replace_form(text: &mut String, form: &str) {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let (mut copied, mut index) = (0, 0);
    while index + form.len() <= bytes.len() {
        if is_form_prefix(&bytes[index..index + form.len()], form.as_bytes()) {
            out.push_str(&text[copied..index]);
            out.push_str(REDACTED);
            index += form.len();
            copied = index;
        } else {
            index += 1;
        }
    }
    out.push_str(&text[copied..]);
    *text = out;
}

/// Replaces a trailing prefix of `form` (at least `MIN_KEY_FRAGMENT` bytes) with `REDACTED`.
fn redact_cut_tail(text: &mut String, form: &str) {
    let start = text
        .char_indices()
        .map(|(index, _)| index)
        .skip_while(|&index| text.len() - index > form.len())
        .find(|&index| {
            let tail = &text.as_bytes()[index..];
            tail.len() >= MIN_KEY_FRAGMENT && is_form_prefix(tail, form.as_bytes())
        });
    if let Some(start) = start {
        text.truncate(start);
        text.push_str(REDACTED);
    }
}

/// RFC 3986 percent-encoding: everything but the unreserved characters becomes `%XX`.
fn percent_encode(text: &str) -> String {
    let mut encoded = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

impl fmt::Display for ConnectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match &self.failure {
            TransportFailure::Http { status, .. } => {
                write!(f, "Gemini Live upgrade refused (HTTP {status})")
            }
            TransportFailure::Network => f.write_str("Gemini Live connection failed"),
            TransportFailure::Malformed => f.write_str("Gemini Live sent a malformed reply"),
        }
    }
}

// Same wording as `Display`: a derived Debug would print the body.
impl fmt::Debug for ConnectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

impl std::error::Error for ConnectError {}

/// One open Live WebSocket.
pub struct WsTransport {
    socket: Socket,
    key: String,
    /// Set once the socket reported its end, so a later `recv` repeats it instead of polling a
    /// finished stream.
    ended: Option<Option<CloseInfo>>,
}

impl Drop for WsTransport {
    fn drop(&mut self) {
        self.key.zeroize();
    }
}

impl WsTransport {
    /// Opens a socket to `url` with `key` in the `x-goog-api-key` upgrade header.
    pub async fn connect(url: &str, key: &str) -> Result<Self, ConnectError> {
        let mut request = url
            .into_client_request()
            .map_err(|_| ConnectError::network())?;
        let mut value = HeaderValue::from_str(key).map_err(|_| ConnectError {
            failure: TransportFailure::Http {
                status: 401,
                body: String::new(),
            },
        })?;
        // Keeps the key out of any `Debug` print of the request.
        value.set_sensitive(true);
        request
            .headers_mut()
            .insert(HeaderName::from_static(KEY_HEADER), value);

        let connected = tokio::time::timeout(
            CONNECT_TIMEOUT,
            connect_async_with_config(request, Some(socket_config()), false),
        )
        .await;
        match connected {
            Ok(Ok((socket, _response))) => Ok(Self {
                socket,
                key: key.to_owned(),
                ended: None,
            }),
            Ok(Err(WsError::Http(response))) => Err(ConnectError::http(
                response.status().as_u16(),
                response.body().as_deref().unwrap_or_default(),
                key,
            )),
            Ok(Err(_)) | Err(_) => Err(ConnectError::network()),
        }
    }

    fn end(&mut self, info: Option<CloseInfo>) -> Incoming {
        self.ended = Some(info.clone());
        Incoming::Closed(info)
    }
}

impl LiveTransport for WsTransport {
    fn send_text(&mut self, text: String) -> BoxFuture<'_, Result<(), SendFailed>> {
        Box::pin(async move {
            self.socket
                .send(Message::text(text))
                .await
                .map_err(|_| SendFailed)
        })
    }

    fn recv(&mut self) -> BoxFuture<'_, Incoming> {
        Box::pin(async move {
            if let Some(info) = &self.ended {
                return Incoming::Closed(info.clone());
            }
            loop {
                match self.socket.next().await {
                    Some(Ok(Message::Text(text))) => return Incoming::Text(text.to_string()),
                    // Gemini sends its JSON as binary frames too; a non-UTF-8 one is not ours.
                    Some(Ok(Message::Binary(bytes))) => {
                        if let Ok(text) = String::from_utf8(bytes.to_vec()) {
                            return Incoming::Text(text);
                        }
                    }
                    Some(Ok(Message::Close(frame))) => {
                        let info = match frame {
                            Some(frame) => CloseInfo {
                                code: u16::from(frame.code),
                                reason: scrub_key(frame.reason.to_string(), &self.key),
                            },
                            None => CloseInfo {
                                code: NO_STATUS_CODE,
                                reason: String::new(),
                            },
                        };
                        return self.end(Some(info));
                    }
                    // Ping, pong and raw frames: tungstenite answers pings itself.
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => return self.end(None),
                }
            }
        })
    }

    fn close(&mut self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if self.ended.is_some() {
                return;
            }
            let frame = CloseFrame {
                code: CloseCode::Normal,
                reason: "".into(),
            };
            if self.socket.close(Some(frame)).await.is_err() {
                self.ended = Some(None);
                return;
            }
            // Wait for the server's close reply so the socket is really done before the caller
            // drops it; a silent server only costs `CLOSE_WAIT`.
            let drained = tokio::time::timeout(CLOSE_WAIT, async {
                while let Some(Ok(message)) = self.socket.next().await {
                    if message.is_close() {
                        break;
                    }
                }
            })
            .await;
            let _ = drained;
            self.ended = Some(None);
        })
    }
}

#[cfg(test)]
#[path = "ws.test.rs"]
mod tests;
