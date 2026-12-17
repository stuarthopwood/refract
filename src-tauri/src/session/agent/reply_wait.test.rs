use super::*;
use crate::session::agent::pause_subagents::fixture::{fixture_with, Stub};

fn assistant(id: &str, text: &str) -> Arc<TranscriptItem> {
    Arc::new(TranscriptItem::AssistantText {
        id: id.into(),
        text: text.into(),
        streaming: false,
    })
}

fn user(id: &str) -> Arc<TranscriptItem> {
    Arc::new(TranscriptItem::User {
        id: id.into(),
        text: "hi".into(),
        at: 0,
        file_attachments: Vec::new(),
        images: Vec::new(),
        source: None,
    })
}

async fn running_agent() -> Arc<SessionAgent> {
    let agent = fixture_with(Stub::default()).await.agent;
    set(&agent, SessionStatus::Idle, 2).await;
    agent
}

async fn set(agent: &SessionAgent, status: SessionStatus, generation: u64) {
    let mut state = agent.state.lock().await;
    state.status = status;
    state.turn_generation = generation;
}

async fn add(agent: &SessionAgent, item: Arc<TranscriptItem>) {
    let item = Arc::try_unwrap(item).unwrap_or_else(|_| unreachable!("a fresh item"));
    agent.state.lock().await.transcript.upsert_item(item);
}

/// Drives a spawned waiter on the paused clock one poll at a time, so a hang fails the test.
async fn finish_within_polls<T>(waiting: tokio::task::JoinHandle<T>) -> T {
    for _ in 0..5 {
        if waiting.is_finished() {
            break;
        }
        tokio::time::advance(Duration::from_millis(POLL_MS)).await;
        tokio::task::yield_now().await;
    }
    tokio::time::timeout(Duration::from_millis(POLL_MS), waiting)
        .await
        .expect("the waiter must finish within a few polls")
        .unwrap()
}

#[test]
fn the_last_non_empty_assistant_text_is_the_reply() {
    let items = [
        assistant("a", "first"),
        assistant("b", "  done "),
        assistant("c", " "),
    ];
    assert_eq!(reply_after_last_user(&items).as_deref(), Some("done"));
}

#[test]
fn no_assistant_text_is_no_reply() {
    assert_eq!(reply_after_last_user(&[]), None);
    assert_eq!(reply_after_last_user(&[assistant("a", "")]), None);
}

#[test]
fn a_reply_from_an_earlier_turn_is_not_the_reply_to_the_newest_message() {
    let items = [user("u1"), assistant("a1", "old answer"), user("u2")];
    assert_eq!(reply_after_last_user(&items), None);

    let answered = [
        user("u1"),
        assistant("a1", "old answer"),
        user("u2"),
        assistant("a2", "new answer"),
    ];
    assert_eq!(
        reply_after_last_user(&answered).as_deref(),
        Some("new answer")
    );
}

#[test]
fn the_newest_user_item_id_is_found_past_assistant_items() {
    let items = [user("u1"), user("u2"), assistant("a", "x")];
    assert_eq!(last_user_id(&items), Some("u2"));
    assert_eq!(last_user_id(&[assistant("a", "x")]), None);
}

#[tokio::test]
async fn a_stopped_agent_has_no_idle_generation() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    set(&fx.agent, SessionStatus::Idle, 2).await;
    let err = fx.agent.idle_turn_generation().await.unwrap_err();
    assert_eq!(err.code, STOPPED_CODE);

    let running = running_agent().await;
    set(&running, SessionStatus::Stopped, 2).await;
    let err = running.idle_turn_generation().await.unwrap_err();
    assert_eq!(err.code, STOPPED_CODE);
}

#[tokio::test]
async fn a_busy_agent_has_no_idle_generation_and_an_idle_one_reports_its_generation() {
    let agent = running_agent().await;
    for status in [SessionStatus::Working, SessionStatus::NeedsYou] {
        set(&agent, status, 3).await;
        let err = agent.idle_turn_generation().await.unwrap_err();
        assert_eq!(err.code, "reply-not-idle");
    }
    set(&agent, SessionStatus::Idle, 6).await;
    assert_eq!(agent.idle_turn_generation().await.unwrap(), 6);
}

#[tokio::test]
async fn waiting_for_a_reply_on_a_stopped_agent_fails_as_stopped() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    let err = fx.agent.wait_for_reply_after(0).await.unwrap_err();
    assert_eq!(err.code, STOPPED_CODE);
}

#[tokio::test]
async fn the_reply_waits_through_a_busy_agent_and_an_odd_generation() {
    let agent = running_agent().await;
    tokio::time::pause();
    add(&agent, user("u1")).await;
    add(&agent, assistant("a1", "answer")).await;

    for (status, generation) in [
        (SessionStatus::Working, 4),
        (SessionStatus::NeedsYou, 4),
        (SessionStatus::Idle, 5),
        (SessionStatus::Idle, 2),
    ] {
        set(&agent, status, generation).await;
        let waiting = {
            let agent = agent.clone();
            tokio::spawn(async move { agent.wait_for_reply_after(2).await })
        };
        tokio::task::yield_now().await;
        for _ in 0..4 {
            tokio::time::advance(Duration::from_millis(POLL_MS)).await;
        }
        assert!(
            !waiting.is_finished(),
            "{status:?}/{generation} must keep waiting"
        );
        waiting.abort();
    }

    set(&agent, SessionStatus::Idle, 4).await;
    assert_eq!(agent.wait_for_reply_after(2).await.unwrap(), "answer");
}

#[tokio::test]
async fn a_settled_turn_without_assistant_text_is_an_empty_reply_error() {
    let agent = running_agent().await;
    add(&agent, user("u1")).await;
    set(&agent, SessionStatus::Idle, 4).await;
    let err = agent.wait_for_reply_after(2).await.unwrap_err();
    assert_eq!(err.code, "reply-empty");
}

#[tokio::test]
async fn the_new_user_item_is_the_one_after_the_previous_id() {
    let agent = running_agent().await;
    tokio::time::pause();
    add(&agent, user("u1")).await;
    assert_eq!(agent.last_user_item_id().await.as_deref(), Some("u1"));

    let waiting = {
        let agent = agent.clone();
        tokio::spawn(async move { agent.wait_for_user_item_after(Some("u1")).await })
    };
    tokio::task::yield_now().await;
    tokio::time::advance(Duration::from_millis(250)).await;
    assert!(!waiting.is_finished(), "u1 is the old message");

    add(&agent, user("u2")).await;
    assert_eq!(finish_within_polls(waiting).await.unwrap(), "u2");
}

#[tokio::test]
async fn an_agent_with_no_user_item_yet_returns_the_first_one() {
    let agent = running_agent().await;
    assert_eq!(agent.last_user_item_id().await, None);
    add(&agent, user("u1")).await;
    assert_eq!(agent.wait_for_user_item_after(None).await.unwrap(), "u1");
}

#[tokio::test]
async fn a_message_that_never_reaches_the_transcript_times_out() {
    let agent = running_agent().await;
    add(&agent, user("u1")).await;
    tokio::time::pause();
    let waiting = {
        let agent = agent.clone();
        tokio::spawn(async move { agent.wait_for_user_item_after(Some("u1")).await })
    };
    tokio::task::yield_now().await;

    let just_under = USER_ITEM_TIMEOUT - Duration::from_millis(1);
    let mut elapsed = Duration::ZERO;
    while elapsed + Duration::from_millis(POLL_MS) < just_under {
        tokio::time::advance(Duration::from_millis(POLL_MS)).await;
        elapsed += Duration::from_millis(POLL_MS);
    }
    tokio::time::advance(just_under - elapsed).await;
    assert!(!waiting.is_finished(), "must still wait before the timeout");

    tokio::time::advance(Duration::from_millis(1 + POLL_MS)).await;
    let settled = tokio::time::timeout(Duration::from_millis(POLL_MS), waiting)
        .await
        .expect("the wait must end within one poll of the timeout");
    assert_eq!(settled.unwrap().unwrap_err().code, "reply-no-message");
}

#[tokio::test]
async fn waiting_for_a_user_item_on_a_stopped_agent_fails_as_stopped() {
    let fx = fixture_with(Stub {
        stopped: true,
        ..Stub::default()
    })
    .await;
    let err = fx.agent.wait_for_user_item_after(None).await.unwrap_err();
    assert_eq!(err.code, STOPPED_CODE);
}
