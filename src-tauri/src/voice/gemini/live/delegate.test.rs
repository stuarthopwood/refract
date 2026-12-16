use super::*;
use crate::voice::gemini::live::clock::FakeClock;

fn runner(behaviour: Behaviour, when_idle: bool) -> (Arc<FakeDelegate>, FakeClock, ToolRunner) {
    let delegate = Arc::new(FakeDelegate::new(behaviour));
    let clock = FakeClock::new();
    let runner = ToolRunner::new(delegate.clone(), Arc::new(clock.clone()), when_idle);
    (delegate, clock, runner)
}

fn call(id: &str, name: &str, args: Value) -> FunctionCall {
    FunctionCall {
        id: id.to_owned(),
        name: name.to_owned(),
        args,
    }
}

fn ask(id: &str, request: &str) -> FunctionCall {
    call(id, ASK_PERSONAL_AGENT, json!({ "request": request }))
}

async fn settle() {
    for _ in 0..5 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test]
async fn a_tool_call_reaches_the_delegate_once_and_returns_its_reply_under_the_same_id() {
    let (delegate, _clock, runner) = runner(Behaviour::Reply("Two meetings today.".into()), true);
    let response = runner.start(ask("call-7", "what is on my calendar?")).await;
    assert_eq!(response.id, "call-7");
    assert_eq!(response.name, ASK_PERSONAL_AGENT);
    assert_eq!(
        response.response,
        json!({ "output": "Two meetings today." })
    );
    assert_eq!(
        *delegate.requests.lock().unwrap(),
        vec!["what is on my calendar?"]
    );
    assert_eq!(runner.pending(), 0);
}

#[tokio::test]
async fn scheduling_is_when_idle_only_at_the_minimal_thinking_level() {
    let (_, _, minimal) = runner(Behaviour::Reply("ok".into()), true);
    let (_, _, deeper) = runner(Behaviour::Reply("ok".into()), false);
    assert_eq!(
        minimal.start(ask("a", "x")).await.scheduling.as_deref(),
        Some("WHEN_IDLE")
    );
    assert_eq!(deeper.start(ask("a", "x")).await.scheduling, None);
}

#[tokio::test]
async fn a_rejected_request_answers_with_an_error_naming_the_rejection() {
    let (_, _, runner) = runner(Behaviour::Reject("approval declined".into()), true);
    let response = runner.start(ask("c1", "delete it")).await;
    assert_eq!(response.id, "c1");
    let error = response.response["error"].as_str().unwrap();
    assert!(error.contains("rejected") && error.contains("approval declined"));
    assert!(response.response.get("output").is_none());
}

#[tokio::test]
async fn a_failed_request_answers_with_an_error_not_a_missing_response() {
    let (_, _, runner) = runner(Behaviour::Fail("session is closed".into()), true);
    let response = runner.start(ask("c2", "hello")).await;
    let error = response.response["error"].as_str().unwrap();
    assert!(error.contains("could not answer") && error.contains("session is closed"));
}

#[tokio::test]
async fn silence_for_300_seconds_times_the_call_out_with_one_error_response() {
    let (_, clock, runner) = runner(Behaviour::Hang, true);
    let task = tokio::spawn(runner.start(ask("c3", "slow")));
    settle().await;

    clock.advance(Duration::from_secs(299));
    settle().await;
    assert!(!task.is_finished(), "gave up one second early");

    clock.advance(Duration::from_secs(1));
    let response = task.await.unwrap();
    assert_eq!(response.id, "c3");
    assert!(response.response["error"]
        .as_str()
        .unwrap()
        .contains("in time"));
    assert_eq!(runner.pending(), 0);
}

#[tokio::test]
async fn a_cancellation_ends_the_wait_with_one_error_response() {
    let (_, clock, runner) = runner(Behaviour::Hang, true);
    let task = tokio::spawn(runner.start(ask("c4", "never mind")));
    settle().await;
    assert_eq!(runner.pending(), 1);

    runner.cancel(&["c4".to_owned()]);
    let response = task.await.unwrap();
    assert_eq!(response.id, "c4");
    assert!(response.response["error"]
        .as_str()
        .unwrap()
        .contains("cancelled"));
    assert_eq!(runner.pending(), 0);
    clock.advance(DELEGATE_TIMEOUT);
}

#[tokio::test]
async fn a_cancellation_for_an_id_that_is_not_pending_changes_nothing() {
    let (_, _, runner) = runner(Behaviour::Hang, true);
    let task = tokio::spawn(runner.start(ask("c5", "keep going")));
    settle().await;
    runner.cancel(&["other".to_owned()]);
    settle().await;
    assert!(!task.is_finished());
    assert_eq!(runner.pending(), 1);
    runner.cancel(&["c5".to_owned()]);
    task.await.unwrap();
}

#[tokio::test]
async fn a_cancellation_that_arrives_before_polling_still_wins() {
    let (_, _, runner) = runner(Behaviour::Hang, true);
    let work = runner.start(ask("c6", "early"));
    runner.cancel(&["c6".to_owned()]);
    let response = work.await;
    assert!(response.response["error"]
        .as_str()
        .unwrap()
        .contains("cancelled"));
}

#[tokio::test]
async fn an_unknown_function_gets_an_error_result_and_never_reaches_the_delegate() {
    let (delegate, _, runner) = runner(Behaviour::Reply("no".into()), true);
    let response = runner
        .start(call("c7", "delete_everything", json!({ "request": "now" })))
        .await;
    assert_eq!(response.id, "c7");
    assert_eq!(response.name, "delete_everything");
    assert!(response.response["error"]
        .as_str()
        .unwrap()
        .contains("Unknown function"));
    assert!(delegate.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_missing_or_blank_request_is_an_error_result() {
    let (delegate, _, runner) = runner(Behaviour::Reply("no".into()), true);
    for args in [
        json!({}),
        json!({ "request": "   " }),
        json!({ "request": 4 }),
    ] {
        let response = runner.start(call("c8", ASK_PERSONAL_AGENT, args)).await;
        assert!(response.response.get("error").is_some());
    }
    assert!(delegate.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_long_reply_is_cut_to_32_kb_and_says_so() {
    let (_, _, runner) = runner(Behaviour::Reply("a".repeat(RESULT_LIMIT_BYTES * 2)), true);
    let response = runner.start(ask("c9", "dump the log")).await;
    let output = response.response["output"].as_str().unwrap();
    assert_eq!(output.len(), RESULT_LIMIT_BYTES);
    assert!(output.ends_with("[reply cut short]"));
}

#[test]
fn truncation_never_splits_a_character() {
    let text = "é".repeat(RESULT_LIMIT_BYTES);
    let cut = truncate(&text);
    assert!(cut.len() <= RESULT_LIMIT_BYTES);
    assert!(cut.ends_with("[reply cut short]"));
}

#[test]
fn a_reply_at_the_limit_is_sent_whole() {
    let text = "b".repeat(RESULT_LIMIT_BYTES);
    assert_eq!(truncate(&text), text);
}
