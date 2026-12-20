use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde_json::json;

use super::*;
use crate::avatar::emotion::RestEmotion;
use crate::avatar::event::AvatarStateEvent;
use crate::avatar::test_support::{make_state, personal_id, project_id};

type Sink = Arc<Mutex<Vec<AvatarStateEvent>>>;

/// A driver already tracking "p1": `run` no longer tracks, its caller does.
fn recording_driver() -> (Arc<AvatarDriver>, Sink) {
    let sink: Sink = Arc::default();
    let out = sink.clone();
    let driver = Arc::new(AvatarDriver::new(Arc::new(move |e| {
        out.lock().unwrap().push(e.clone())
    })));
    driver.track("p1", Instant::now());
    (driver, sink)
}

async fn until(what: &str, mut done: impl FnMut() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out waiting for {what}");
}

fn rests(sink: &Sink) -> Vec<RestEmotion> {
    sink.lock()
        .unwrap()
        .iter()
        .map(|e| e.rest_emotion)
        .collect()
}

#[tokio::test]
async fn a_status_walk_drives_the_character_idle_working_waiting_idle() {
    let (driver, sink) = recording_driver();
    let (tx, rx) = watch::channel(SessionStatus::Idle);
    let task = tokio::spawn(run(
        driver.clone(),
        "p1".into(),
        rx,
        Duration::from_secs(3600),
        Instant::now,
    ));
    until("the seed", || sink.lock().unwrap().len() == 1).await;
    for (status, seen) in [
        (SessionStatus::Working, 2),
        (SessionStatus::NeedsYou, 3),
        (SessionStatus::Idle, 4),
    ] {
        tx.send(status).unwrap();
        until("the status to emit", || sink.lock().unwrap().len() == seen).await;
    }
    assert_eq!(
        rests(&sink),
        [
            RestEmotion::Idle,
            RestEmotion::Thinking,
            RestEmotion::Waiting,
            RestEmotion::Idle
        ]
    );
    task.abort();
}

#[tokio::test]
async fn the_tap_stops_and_untracks_when_the_session_is_dropped() {
    let (driver, _sink) = recording_driver();
    let (tx, rx) = watch::channel(SessionStatus::Idle);
    let task = tokio::spawn(run(
        driver.clone(),
        "p1".into(),
        rx,
        Duration::from_secs(3600),
        Instant::now,
    ));
    until("the seed", || driver.state("p1").is_some()).await;
    drop(tx);
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("the tap ends once the status sender is gone")
        .expect("the tap does not panic");
    assert!(!driver.is_tracked("p1"));
    assert!(driver.state("p1").is_none());
}

#[tokio::test]
async fn the_pose_starts_from_the_status_the_session_already_has() {
    let (driver, sink) = recording_driver();
    let (_tx, rx) = watch::channel(SessionStatus::Working);
    let task = tokio::spawn(run(
        driver.clone(),
        "p1".into(),
        rx,
        Duration::from_secs(3600),
        Instant::now,
    ));
    until("the seed", || !rests(&sink).is_empty()).await;
    assert_eq!(rests(&sink), [RestEmotion::Thinking]);
    assert_eq!(
        driver.state("p1").map(|event| event.rest_emotion),
        Some(RestEmotion::Thinking)
    );
    task.abort();
}

#[tokio::test]
async fn a_frame_signal_that_landed_before_the_tap_ran_is_not_overwritten_by_the_seed() {
    let (driver, sink) = recording_driver();
    driver.signal("p1", AvatarSignal::ToolRunning, Instant::now());
    let before = driver
        .state("p1")
        .expect("the frame produced a snapshot")
        .rest_emotion;
    let (_tx, rx) = watch::channel(SessionStatus::Idle);
    let task = tokio::spawn(run(
        driver.clone(),
        "p1".into(),
        rx,
        Duration::from_secs(3600),
        Instant::now,
    ));
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(sink.lock().unwrap().len(), 1, "the seed emitted nothing");
    assert_eq!(driver.state("p1").map(|e| e.rest_emotion), Some(before));
    task.abort();
}

#[tokio::test]
async fn the_periodic_tick_puts_a_silent_idle_session_to_sleep() {
    let (driver, sink) = recording_driver();
    let (tx, rx) = watch::channel(SessionStatus::Idle);
    let base = Instant::now();
    let offset = Arc::new(AtomicU64::new(0));
    let skew = offset.clone();
    let task = tokio::spawn(run(
        driver.clone(),
        "p1".into(),
        rx,
        Duration::from_millis(10),
        move || base + Duration::from_secs(skew.load(Ordering::SeqCst)),
    ));
    until("the seed", || rests(&sink) == [RestEmotion::Idle]).await;
    offset.store(301, Ordering::SeqCst);
    until("sleepy", || {
        rests(&sink) == [RestEmotion::Idle, RestEmotion::Sleepy]
    })
    .await;
    // Any later signal wakes it.
    tx.send(SessionStatus::Working).unwrap();
    until("the wake", || rests(&sink).len() == 3).await;
    assert_eq!(rests(&sink)[2], RestEmotion::Thinking);
    task.abort();
}

#[test]
fn frames_map_to_text_free_signals() {
    let thinking =
        json!({ "assistantMessageEvent": { "type": "thinking_delta", "delta": "secret" } });
    let text = json!({ "assistantMessageEvent": { "type": "text_delta", "delta": "hello" } });
    let failed = json!({ "message": { "stopReason": "error", "errorMessage": "boom" } });
    let fine = json!({ "message": { "stopReason": "stop" } });
    let cases = [
        (
            "tool_execution_start",
            json!({ "toolName": "bash" }),
            Some(AvatarSignal::ToolRunning),
        ),
        ("message_update", thinking, Some(AvatarSignal::Thinking)),
        ("message_update", text, None),
        ("message_end", failed, Some(AvatarSignal::TurnError)),
        ("message_end", fine, None),
        (
            "prompt_result",
            json!({ "status": "error", "error": "x" }),
            Some(AvatarSignal::TurnError),
        ),
        ("prompt_result", json!({ "status": "aborted" }), None),
        ("agent_end", json!({}), None),
    ];
    for (frame_type, frame, want) in cases {
        assert_eq!(
            signal_for_frame(frame_type, &frame),
            want,
            "{frame_type} {frame}"
        );
    }
}

#[tokio::test]
async fn only_a_personal_agent_session_gets_a_tap() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;
    let manager = &state.session_manager;
    let driver = manager.avatar().clone();

    let _project_agent = manager.get_or_create_agent(&project);
    let _personal_agent = manager.get_or_create_agent(&personal);
    assert!(
        driver.is_tracked(&personal),
        "a Personal Session is tracked before its agent can emit a frame"
    );
    // A contended registry would settle in a task instead; give that a beat before the last check.
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(
        driver.is_tracked(&personal),
        "the Personal Session stays tracked once the task has settled"
    );
    assert!(!driver.is_tracked(&project));
}

#[tokio::test]
async fn a_contended_registry_settles_in_the_task_and_still_tracks_a_personal_session() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let project = project_id(&state, &personal).await;
    let manager = &state.session_manager;
    let driver = manager.avatar().clone();
    assert!(!driver.is_tracked(&personal));

    let guard = state.registry.lock().await;
    let _personal_agent = manager.get_or_create_agent(&personal);
    let _project_agent = manager.get_or_create_agent(&project);
    assert!(
        !driver.is_tracked(&personal),
        "the registry is held, so the kind cannot be known yet"
    );
    drop(guard);

    until("the task to track the Personal Session", || {
        driver.is_tracked(&personal)
    })
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(!driver.is_tracked(&project));
}

#[tokio::test]
async fn run_leaves_an_untracked_session_untracked() {
    let (driver, sink) = recording_driver();
    driver.untrack("p1");
    let (tx, rx) = watch::channel(SessionStatus::Working);
    drop(tx);
    tokio::time::timeout(
        Duration::from_secs(5),
        run(driver.clone(), "p1".into(), rx, TICK, Instant::now),
    )
    .await
    .expect("the tap ends once the status sender is gone");
    assert!(!driver.is_tracked("p1"));
    assert!(sink.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_deferred_track_that_lands_after_the_agent_was_removed_is_dropped() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let manager = &state.session_manager;
    let driver = manager.avatar().clone();

    // The contended registry forces the deferred path; removing the agent before it settles is
    // the interleaving that used to leave a removed Session tracked.
    let guard = state.registry.lock().await;
    let _agent = manager.get_or_create_agent(&personal);
    manager.remove_agent(&personal);
    drop(guard);

    let settled = settle_deferred(&Arc::downgrade(manager), &state.registry, &personal).await;
    assert!(!settled);
    assert!(!driver.is_tracked(&personal));
}

#[tokio::test]
async fn a_deferred_track_for_a_live_personal_agent_still_tracks_it() {
    let state = make_state().await;
    let personal = personal_id(&state).await;
    let manager = &state.session_manager;
    let _agent = manager.get_or_create_agent(&personal);
    manager.avatar().untrack(&personal);

    let settled = settle_deferred(&Arc::downgrade(manager), &state.registry, &personal).await;
    assert!(settled);
    assert!(manager.avatar().is_tracked(&personal));
}
