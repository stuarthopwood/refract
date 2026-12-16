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
