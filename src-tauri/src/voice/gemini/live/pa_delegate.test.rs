use std::sync::Mutex;

use super::*;

fn noop() -> OnSent {
    Box::new(|_| {})
}

#[derive(Clone)]
enum Outcome<T> {
    Ok(T),
    Rejected(&'static str),
    Failed(&'static str),
    Gone(&'static str),
}

struct FakeSend {
    sent: Mutex<Vec<String>>,
    awaited: Mutex<Vec<u64>>,
    send_outcome: Outcome<u64>,
    reply_outcome: Outcome<String>,
}

impl FakeSend {
    fn new(send_outcome: Outcome<u64>, reply_outcome: Outcome<String>) -> Arc<Self> {
        Arc::new(Self {
            sent: Mutex::default(),
            awaited: Mutex::default(),
            send_outcome,
            reply_outcome,
        })
    }
}

fn pa_error<T>(outcome: &Outcome<T>) -> Option<PaError> {
    match outcome {
        Outcome::Ok(_) => None,
        Outcome::Rejected(why) => Some(PaError::Rejected((*why).to_owned())),
        Outcome::Failed(why) => Some(PaError::Failed((*why).to_owned())),
        Outcome::Gone(why) => Some(PaError::Gone((*why).to_owned())),
    }
}

impl PaSend for FakeSend {
    fn send(&self, text: String) -> BoxFuture<'_, Result<Sent, PaError>> {
        self.sent.lock().unwrap().push(text);
        Box::pin(async move {
            match (&self.send_outcome, pa_error(&self.send_outcome)) {
                (Outcome::Ok(generation), _) => Ok(Sent {
                    generation: *generation,
                    item_id: format!("item-{generation}"),
                }),
                (_, Some(err)) => Err(err),
                _ => unreachable!(),
            }
        })
    }

    fn await_reply(&self, since_generation: u64) -> BoxFuture<'_, Result<String, PaError>> {
        self.awaited.lock().unwrap().push(since_generation);
        Box::pin(async move {
            match (&self.reply_outcome, pa_error(&self.reply_outcome)) {
                (Outcome::Ok(text), _) => Ok(text.clone()),
                (_, Some(err)) => Err(err),
                _ => unreachable!(),
            }
        })
    }
}

#[tokio::test]
async fn the_request_is_sent_unchanged_and_the_reply_is_waited_for_after_the_sent_generation() {
    let fake = FakeSend::new(Outcome::Ok(6), Outcome::Ok("It is done.".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());
    let request = "  Open the settings\nand check the key  ".to_owned();

    let reply = delegate.ask(request.clone(), noop()).await;

    assert_eq!(reply, Ok("It is done.".to_owned()));
    assert_eq!(*fake.sent.lock().unwrap(), vec![request]);
    assert_eq!(*fake.awaited.lock().unwrap(), vec![6]);
}

#[tokio::test]
async fn a_refused_send_is_a_rejection_and_nothing_is_awaited() {
    let fake = FakeSend::new(Outcome::Rejected("paused"), Outcome::Ok("never".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());

    let reply = delegate.ask("hello".into(), noop()).await;

    assert_eq!(reply, Err(DelegateError::Rejected("paused".into())));
    assert!(fake.awaited.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_failed_send_is_a_failure_and_nothing_is_awaited() {
    let fake = FakeSend::new(Outcome::Failed("not running"), Outcome::Ok("never".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());

    let reply = delegate.ask("hello".into(), noop()).await;

    assert_eq!(reply, Err(DelegateError::Failed("not running".into())));
    assert!(fake.awaited.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_failed_wait_is_a_failure() {
    let fake = FakeSend::new(Outcome::Ok(2), Outcome::Failed("stopped"));
    let delegate = PersonalAgentDelegate::new(fake);

    let reply = delegate.ask("hello".into(), noop()).await;

    assert_eq!(reply, Err(DelegateError::Failed("stopped".into())));
}

#[tokio::test]
async fn a_rejected_wait_is_a_rejection() {
    let fake = FakeSend::new(Outcome::Ok(2), Outcome::Rejected("declined"));
    let delegate = PersonalAgentDelegate::new(fake);

    let reply = delegate.ask("hello".into(), noop()).await;

    assert_eq!(reply, Err(DelegateError::Rejected("declined".into())));
}

#[tokio::test]
async fn an_oversize_request_is_rejected_before_anything_is_sent() {
    let fake = FakeSend::new(Outcome::Ok(2), Outcome::Ok("never".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());

    let reply = delegate.ask("x".repeat(MAX_TEXT_BYTES + 1), noop()).await;

    assert!(matches!(reply, Err(DelegateError::Rejected(_))));
    assert!(fake.sent.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_request_of_exactly_the_limit_is_sent() {
    let fake = FakeSend::new(Outcome::Ok(2), Outcome::Ok("ok".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());

    let reply = delegate.ask("x".repeat(MAX_TEXT_BYTES), noop()).await;

    assert_eq!(reply, Ok("ok".to_owned()));
    assert_eq!(fake.sent.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn on_sent_gets_the_transcript_item_id_before_the_reply_is_awaited() {
    let fake = FakeSend::new(Outcome::Ok(6), Outcome::Ok("done".into()));
    let delegate = PersonalAgentDelegate::new(fake.clone());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();

    let reply = delegate
        .ask(
            "hi".into(),
            Box::new(move |id| sink.lock().unwrap().push(id)),
        )
        .await;

    assert_eq!(reply, Ok("done".to_owned()));
    assert_eq!(*seen.lock().unwrap(), vec!["item-6".to_owned()]);
}

#[tokio::test]
async fn on_sent_is_not_called_when_the_send_fails() {
    let fake = FakeSend::new(Outcome::Failed("not running"), Outcome::Ok("never".into()));
    let delegate = PersonalAgentDelegate::new(fake);
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();

    let _ = delegate
        .ask(
            "hi".into(),
            Box::new(move |id| sink.lock().unwrap().push(id)),
        )
        .await;

    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_stopped_agent_is_gone_at_send_and_at_wait() {
    let at_send = FakeSend::new(Outcome::Gone("stopped"), Outcome::Ok("never".into()));
    let reply = PersonalAgentDelegate::new(at_send)
        .ask("hi".into(), noop())
        .await;
    assert_eq!(reply, Err(DelegateError::Gone("stopped".into())));

    let at_wait = FakeSend::new(Outcome::Ok(2), Outcome::Gone("removed"));
    let reply = PersonalAgentDelegate::new(at_wait)
        .ask("hi".into(), noop())
        .await;
    assert_eq!(reply, Err(DelegateError::Gone("removed".into())));
}

/// Models the serial agent: a send while another turn is unanswered would share its item and reply.
#[derive(Default)]
struct SerialAgent {
    in_flight: std::sync::atomic::AtomicUsize,
    max_in_flight: std::sync::atomic::AtomicUsize,
    sent: Mutex<Vec<String>>,
}

impl PaSend for SerialAgent {
    fn send(&self, text: String) -> BoxFuture<'_, Result<Sent, PaError>> {
        use std::sync::atomic::Ordering::SeqCst;
        Box::pin(async move {
            let now = self.in_flight.fetch_add(1, SeqCst) + 1;
            self.max_in_flight.fetch_max(now, SeqCst);
            tokio::task::yield_now().await;
            let mut sent = self.sent.lock().unwrap();
            sent.push(text);
            let n = sent.len() as u64;
            Ok(Sent {
                generation: n,
                item_id: format!("item-{n}"),
            })
        })
    }

    fn await_reply(&self, since_generation: u64) -> BoxFuture<'_, Result<String, PaError>> {
        use std::sync::atomic::Ordering::SeqCst;
        Box::pin(async move {
            tokio::task::yield_now().await;
            let text = self.sent.lock().unwrap()[since_generation as usize - 1].clone();
            self.in_flight.fetch_sub(1, SeqCst);
            Ok(format!("reply to {text}"))
        })
    }
}

#[tokio::test]
async fn two_concurrent_asks_each_get_their_own_item_and_reply_in_order() {
    let agent = Arc::new(SerialAgent::default());
    let delegate = PersonalAgentDelegate::new(agent.clone());
    let items = Arc::new(Mutex::new(Vec::new()));
    let record = |tag: &'static str| {
        let sink = items.clone();
        Box::new(move |id: String| sink.lock().unwrap().push((tag, id))) as OnSent
    };

    let (first, second) = tokio::join!(
        delegate.ask("one".into(), record("one")),
        delegate.ask("two".into(), record("two")),
    );

    assert_eq!(first, Ok("reply to one".to_owned()));
    assert_eq!(second, Ok("reply to two".to_owned()));
    assert_eq!(
        *items.lock().unwrap(),
        vec![("one", "item-1".to_owned()), ("two", "item-2".to_owned())]
    );
    assert_eq!(
        agent
            .max_in_flight
            .load(std::sync::atomic::Ordering::SeqCst),
        1
    );
}

#[test]
fn only_a_stopped_session_error_maps_to_gone() {
    let stopped = AgentError::new("reply-stopped", "The Session has stopped.");
    let busy = AgentError::new("reply-not-idle", "The Session is busy or not running.");
    assert_eq!(
        into_pa(stopped),
        PaError::Gone("The Session has stopped.".into())
    );
    assert!(matches!(into_pa(busy), PaError::Failed(_)));
}

/// Holds every turn open until the test releases a reply, so overlapping turns are observable.
struct GatedAgent {
    sent: Mutex<Vec<String>>,
    awaiting: std::sync::atomic::AtomicUsize,
    release: tokio::sync::Semaphore,
}

impl Default for GatedAgent {
    fn default() -> Self {
        Self {
            sent: Mutex::default(),
            awaiting: std::sync::atomic::AtomicUsize::default(),
            release: tokio::sync::Semaphore::new(0),
        }
    }
}

impl PaSend for GatedAgent {
    fn send(&self, text: String) -> BoxFuture<'_, Result<Sent, PaError>> {
        Box::pin(async move {
            let mut sent = self.sent.lock().unwrap();
            sent.push(text);
            let n = sent.len() as u64;
            Ok(Sent {
                generation: n,
                item_id: format!("item-{n}"),
            })
        })
    }

    fn await_reply(&self, since_generation: u64) -> BoxFuture<'_, Result<String, PaError>> {
        Box::pin(async move {
            self.awaiting
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.release.acquire().await.unwrap().forget();
            let text = self.sent.lock().unwrap()[since_generation as usize - 1].clone();
            Ok(format!("reply to {text}"))
        })
    }
}

async fn settle() {
    for _ in 0..5 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn asks_to_different_agents_are_in_flight_at_the_same_time() {
    use std::sync::atomic::Ordering::SeqCst;
    let first = Arc::new(GatedAgent::default());
    let second = Arc::new(GatedAgent::default());
    let first_delegate = Arc::new(PersonalAgentDelegate::new(first.clone()));
    let second_delegate = Arc::new(PersonalAgentDelegate::new(second.clone()));
    let a = tokio::spawn(async move { first_delegate.ask("one".into(), noop()).await });
    let b = tokio::spawn(async move { second_delegate.ask("two".into(), noop()).await });
    settle().await;

    assert_eq!(first.awaiting.load(SeqCst), 1);
    assert_eq!(second.awaiting.load(SeqCst), 1);

    first.release.add_permits(1);
    second.release.add_permits(1);
    assert_eq!(a.await.unwrap(), Ok("reply to one".to_owned()));
    assert_eq!(b.await.unwrap(), Ok("reply to two".to_owned()));
}

#[tokio::test(start_paused = true)]
async fn a_call_cancelled_while_waiting_on_the_agent_lock_never_sends_and_the_holder_completes() {
    use crate::voice::gemini::live::clock::FakeClock;
    use crate::voice::gemini::live::delegate::ToolRunner;
    use crate::voice::gemini::live::wire::FunctionCall;

    let agent = Arc::new(GatedAgent::default());
    let runner = ToolRunner::new(
        Arc::new(PersonalAgentDelegate::new(agent.clone())),
        Arc::new(FakeClock::new()),
        false,
    );
    let call = |id: &str, request: &str| FunctionCall {
        id: id.to_owned(),
        name: "ask_personal_agent".to_owned(),
        args: serde_json::json!({ "request": request }),
    };
    let holder = tokio::spawn(runner.start(call("c1", "first"), noop()));
    settle().await;
    let waiter = tokio::spawn(runner.start(call("c2", "second"), noop()));
    settle().await;
    assert_eq!(*agent.sent.lock().unwrap(), vec!["first"]);

    runner.cancel(&["c2".to_owned()]);
    let cancelled = tokio::time::timeout(std::time::Duration::from_secs(5), waiter)
        .await
        .expect("a cancelled waiter must resolve, not hang")
        .unwrap()
        .response;
    assert_eq!(cancelled.id, "c2");
    assert!(cancelled.response["error"]
        .as_str()
        .unwrap()
        .contains("cancelled"));
    assert_eq!(*agent.sent.lock().unwrap(), vec!["first"]);

    agent.release.add_permits(1);
    let done = holder.await.unwrap().response;
    assert_eq!(done.id, "c1");
    assert!(done.response["output"]
        .as_str()
        .unwrap()
        .contains("reply to first"));

    let next = tokio::spawn(runner.start(call("c3", "third"), noop()));
    settle().await;
    agent.release.add_permits(1);
    assert!(next.await.unwrap().response.response["output"]
        .as_str()
        .unwrap()
        .contains("reply to third"));
    assert_eq!(*agent.sent.lock().unwrap(), vec!["first", "third"]);
}
