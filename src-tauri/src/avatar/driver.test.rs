use super::*;
use crate::avatar::emotion::{AvatarEmotion, ReactionEmotion};

struct Rig {
    driver: AvatarDriver,
    sink: Arc<Mutex<Vec<AvatarStateEvent>>>,
    t0: Instant,
}

impl Rig {
    fn new() -> Self {
        let sink: Arc<Mutex<Vec<AvatarStateEvent>>> = Arc::default();
        let out = sink.clone();
        let driver = AvatarDriver::new(Arc::new(move |e| out.lock().unwrap().push(e.clone())));
        let t0 = Instant::now();
        driver.track("p1", t0);
        Self { driver, sink, t0 }
    }

    fn at(&self, secs: u64) -> Instant {
        self.t0 + Duration::from_secs(secs)
    }

    fn send(&self, signal: AvatarSignal, secs: u64) {
        self.driver.signal("p1", signal, self.at(secs));
    }

    fn rest(&self) -> RestEmotion {
        self.driver
            .state("p1")
            .expect("a snapshot exists")
            .rest_emotion
    }
}

use AvatarSignal as S;

#[test]
fn each_row_of_the_state_mapping_yields_its_rest_emotion() {
    let rig = Rig::new();
    let rows = [
        (S::StatusChanged(SessionStatus::Idle), RestEmotion::Idle),
        (
            S::StatusChanged(SessionStatus::Working),
            RestEmotion::Thinking,
        ),
        (S::ToolRunning, RestEmotion::Working),
        (S::Thinking, RestEmotion::Thinking),
        (
            S::StatusChanged(SessionStatus::NeedsYou),
            RestEmotion::Waiting,
        ),
        (S::TurnError, RestEmotion::Concerned),
        (
            S::StatusChanged(SessionStatus::Stopped),
            RestEmotion::Concerned,
        ),
    ];
    for (i, (signal, want)) in rows.into_iter().enumerate() {
        rig.send(signal, i as u64);
        assert_eq!(rig.rest(), want, "after {signal:?}");
    }
    rig.send(S::StatusChanged(SessionStatus::Idle), 20);
    rig.send(S::StatusChanged(SessionStatus::Stopped), 21);
    assert_eq!(
        rig.rest(),
        RestEmotion::Concerned,
        "an idle after an error keeps the worry"
    );
}

#[test]
fn concerned_clears_on_the_next_working() {
    let rig = Rig::new();
    rig.send(S::TurnError, 1);
    rig.send(S::StatusChanged(SessionStatus::Idle), 2);
    rig.send(S::StatusChanged(SessionStatus::Working), 3);
    assert_eq!(rig.rest(), RestEmotion::Thinking);
    rig.send(S::TurnError, 4);
    rig.send(S::ToolRunning, 5);
    assert_eq!(rig.rest(), RestEmotion::Working);
}

#[test]
fn typing_while_working_stays_working_and_listening_returns_to_the_derived_rest() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 1);
    rig.send(S::UserActive(true), 2);
    assert_eq!(rig.rest(), RestEmotion::Working);
    rig.send(S::UserActive(false), 3);

    rig.send(S::StatusChanged(SessionStatus::NeedsYou), 4);
    rig.send(S::UserActive(true), 5);
    assert_eq!(rig.rest(), RestEmotion::Listening);
    rig.send(S::UserActive(false), 6);
    assert_eq!(rig.rest(), RestEmotion::Waiting);
}

#[test]
fn an_idle_session_sleeps_at_300_seconds_and_any_signal_wakes_it() {
    let rig = Rig::new();
    rig.send(S::StatusChanged(SessionStatus::Idle), 0);
    rig.driver.tick(rig.at(299));
    assert_eq!(rig.rest(), RestEmotion::Idle);
    rig.driver.tick(rig.at(300));
    assert_eq!(rig.rest(), RestEmotion::Sleepy);
    let emitted = rig.sink.lock().unwrap().len();
    rig.driver.tick(rig.at(400));
    assert_eq!(rig.sink.lock().unwrap().len(), emitted, "sleepy emits once");

    rig.send(S::StatusChanged(SessionStatus::Idle), 401);
    assert_eq!(
        rig.rest(),
        RestEmotion::Idle,
        "even a no-op signal wakes it"
    );
}

#[test]
fn a_silent_working_or_waiting_session_never_falls_asleep() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 0);
    rig.driver.tick(rig.at(900));
    assert_eq!(rig.rest(), RestEmotion::Working);
    rig.send(S::StatusChanged(SessionStatus::NeedsYou), 901);
    rig.driver.tick(rig.at(2000));
    assert_eq!(rig.rest(), RestEmotion::Waiting);
}

#[test]
fn an_untracked_session_is_ignored() {
    let rig = Rig::new();
    rig.driver.signal("project-1", S::ToolRunning, rig.at(1));
    assert!(!rig.driver.is_tracked("project-1"));
    assert!(rig.driver.state("project-1").is_none());
    assert!(rig.sink.lock().unwrap().is_empty());
}

#[test]
fn nothing_is_emitted_before_a_signal_or_for_a_repeated_rest() {
    let rig = Rig::new();
    assert!(rig.driver.state("p1").is_none());
    rig.send(S::ToolRunning, 1);
    rig.send(S::ToolRunning, 2);
    assert_eq!(rig.sink.lock().unwrap().len(), 1);
}

#[test]
fn emitted_json_never_carries_a_reason_and_seq_increases() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 1);
    rig.send(S::TurnError, 2);
    let events = rig.sink.lock().unwrap();
    assert_eq!(events[1].emotion, AvatarEmotion::Concerned);
    assert!(events[1].seq > events[0].seq);
    for event in events.iter() {
        let json = serde_json::to_value(event).unwrap();
        assert!(json.get("reason").is_none(), "{json}");
    }
}

/// Raises a reaction on the pose's machine, as a future caller of `ManualReaction` would.
fn raise_reaction(rig: &Rig, secs: u64) {
    let mut poses = rig.driver.poses.lock().unwrap();
    let pose = poses.get_mut("p1").expect("p1 is tracked");
    pose.machine.apply_at(
        AgentLifecycleEvent::ManualReaction {
            emotion: ReactionEmotion::Surprised,
            ttl_ms: Some(60_000),
        },
        rig.at(secs),
    );
}

#[test]
fn a_tick_or_a_repeated_signal_does_not_cut_a_live_reaction_short() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 1);
    raise_reaction(&rig, 2);
    let emitted = rig.sink.lock().unwrap().len();

    rig.driver.tick(rig.at(3));
    rig.send(S::ToolRunning, 4);
    rig.driver.tick(rig.at(8));

    assert_eq!(
        rig.sink.lock().unwrap().len(),
        emitted,
        "an unchanged rest publishes nothing"
    );
    let state = rig.driver.state("p1").unwrap();
    assert_eq!(state.emotion, AvatarEmotion::Surprised);
    assert_eq!(state.rest_emotion, RestEmotion::Working);
}

#[test]
fn a_changed_rest_still_replaces_a_live_reaction() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 1);
    raise_reaction(&rig, 2);
    rig.send(S::StatusChanged(SessionStatus::NeedsYou), 3);
    let state = rig.driver.state("p1").unwrap();
    assert_eq!(state.emotion, AvatarEmotion::Waiting);
}

#[test]
fn untracking_drops_the_pose_so_state_is_none_and_signals_and_ticks_skip_it() {
    let rig = Rig::new();
    rig.send(S::ToolRunning, 1);
    assert!(rig.driver.state("p1").is_some());
    let emitted = rig.sink.lock().unwrap().len();

    rig.driver.untrack("p1");

    assert!(!rig.driver.is_tracked("p1"));
    assert!(rig.driver.state("p1").is_none());
    rig.send(S::TurnError, 2);
    rig.driver.tick(rig.at(400));
    assert_eq!(rig.sink.lock().unwrap().len(), emitted);
    assert!(rig.driver.state("p1").is_none());
}
