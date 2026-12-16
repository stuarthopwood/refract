// Runs Gemini's `ask_personal_agent` tool calls: the request goes to the Personal Agent, and every
// call ends in exactly one `FunctionResponse` with the call's id, whatever happened to the request.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::clock::{BoxFuture, Clock};
use super::wire::{FunctionCall, FunctionResponse};

/// The only function the model may call.
pub const ASK_PERSONAL_AGENT: &str = "ask_personal_agent";
/// How long the Personal Agent has to answer before the call is given up.
pub const DELEGATE_TIMEOUT: Duration = Duration::from_secs(300);
/// Largest result sent back; Gemini would reject or choke on more.
pub const RESULT_LIMIT_BYTES: usize = 32 * 1024;
/// `scheduling` value that has the model speak the answer after its current sentence.
pub const WHEN_IDLE: &str = "WHEN_IDLE";

const TRUNCATED_NOTE: &str = "\n[reply cut short]";

/// Why the Personal Agent did not answer; the text is plain and safe to speak.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DelegateError {
    /// The request was refused (for example the user declined an approval).
    Rejected(String),
    /// The request could not be sent or the agent failed.
    Failed(String),
}

/// The Personal Agent as the Live session sees it.
pub trait Delegate: Send + Sync {
    /// Sends `request` as a normal message and resolves with the agent's reply text.
    fn ask(&self, request: String) -> BoxFuture<'_, Result<String, DelegateError>>;
}

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>;

/// Starts and cancels tool calls; one per Live session.
pub struct ToolRunner {
    delegate: Arc<dyn Delegate>,
    clock: Arc<dyn Clock>,
    when_idle: bool,
    pending: Pending,
}

impl ToolRunner {
    /// `when_idle` is true when `thinkingLevel` is `minimal`, the only level where the response may
    /// carry `scheduling`.
    pub fn new(delegate: Arc<dyn Delegate>, clock: Arc<dyn Clock>, when_idle: bool) -> Self {
        Self {
            delegate,
            clock,
            when_idle,
            pending: Pending::default(),
        }
    }

    /// Registers the call so a cancellation can reach it, then returns the work. Poll the future
    /// (typically on its own task) and send its response; it never fails.
    pub fn start(&self, call: FunctionCall) -> BoxFuture<'static, FunctionResponse> {
        let FunctionCall { id, name, args } = call;
        let scheduling = self.when_idle.then(|| WHEN_IDLE.to_owned());
        let respond = move |id: String, name: String, result: Result<String, String>| {
            let response = match result {
                Ok(text) => json!({ "output": truncate(&text) }),
                Err(text) => json!({ "error": truncate(&text) }),
            };
            FunctionResponse {
                id,
                name,
                response,
                scheduling: scheduling.clone(),
            }
        };

        if name != ASK_PERSONAL_AGENT {
            let message = format!("Unknown function \"{}\".", clip_name(&name));
            return Box::pin(async move { respond(id, name, Err(message)) });
        }
        let Some(request) = request_text(&args) else {
            let message = "ask_personal_agent needs a non-empty request.".to_owned();
            return Box::pin(async move { respond(id, name, Err(message)) });
        };

        let (cancel, cancelled) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), cancel);
        let delegate = self.delegate.clone();
        let clock = self.clock.clone();
        let pending = self.pending.clone();
        Box::pin(async move {
            let result = tokio::select! {
                biased;
                reply = delegate.ask(request) => reply.map_err(|err| match err {
                    DelegateError::Rejected(why) => format!("The Personal Agent rejected the request: {why}"),
                    DelegateError::Failed(why) => format!("The Personal Agent could not answer: {why}"),
                }),
                Ok(()) = cancelled => Err("The request was cancelled.".to_owned()),
                () = clock.sleep(DELEGATE_TIMEOUT) => {
                    Err("The Personal Agent did not answer in time.".to_owned())
                }
            };
            pending.lock().unwrap().remove(&id);
            respond(id, name, result)
        })
    }

    /// `toolCallCancellation`: ends the wait of every listed call that is still pending.
    pub fn cancel(&self, ids: &[String]) {
        let mut pending = self.pending.lock().unwrap();
        for id in ids {
            if let Some(cancel) = pending.remove(id) {
                let _ = cancel.send(());
            }
        }
    }

    /// How many calls are still waiting on the Personal Agent.
    pub fn pending(&self) -> usize {
        self.pending.lock().unwrap().len()
    }
}

fn request_text(args: &Value) -> Option<String> {
    let request = args.get("request")?.as_str()?.trim();
    (!request.is_empty()).then(|| request.to_owned())
}

fn clip_name(name: &str) -> String {
    name.chars().take(64).collect()
}

/// Cuts `text` to `RESULT_LIMIT_BYTES` on a character boundary, marking the cut.
pub fn truncate(text: &str) -> String {
    if text.len() <= RESULT_LIMIT_BYTES {
        return text.to_owned();
    }
    let mut end = RESULT_LIMIT_BYTES - TRUNCATED_NOTE.len();
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}{TRUNCATED_NOTE}", &text[..end])
}

#[cfg(test)]
pub use fake::{Behaviour, FakeDelegate};

#[cfg(test)]
mod fake {
    use std::sync::Mutex;

    use super::{BoxFuture, Delegate, DelegateError};

    /// What a `FakeDelegate` does with a request.
    pub enum Behaviour {
        Reply(String),
        Reject(String),
        Fail(String),
        /// Never answers, so only a timeout or a cancellation ends the call.
        Hang,
    }

    /// Records requests and answers as told.
    pub struct FakeDelegate {
        pub requests: Mutex<Vec<String>>,
        behaviour: Behaviour,
    }

    impl FakeDelegate {
        pub fn new(behaviour: Behaviour) -> Self {
            Self {
                requests: Mutex::new(Vec::new()),
                behaviour,
            }
        }
    }

    impl Delegate for FakeDelegate {
        fn ask(&self, request: String) -> BoxFuture<'_, Result<String, DelegateError>> {
            self.requests.lock().unwrap().push(request);
            Box::pin(async move {
                match &self.behaviour {
                    Behaviour::Reply(text) => Ok(text.clone()),
                    Behaviour::Reject(why) => Err(DelegateError::Rejected(why.clone())),
                    Behaviour::Fail(why) => Err(DelegateError::Failed(why.clone())),
                    Behaviour::Hang => std::future::pending().await,
                }
            })
        }
    }
}

#[cfg(test)]
#[path = "delegate.test.rs"]
mod tests;
