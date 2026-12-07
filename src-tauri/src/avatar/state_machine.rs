use std::time::{Duration, Instant};

use super::emotion::{AvatarEmotion, ReactionEmotion, RestEmotion};
use super::event::AvatarStateEvent;

/// Harness events that drive the pose. None carries text (no tool name, prompt or error), so no
/// transcript content can reach an `avatar:state` payload (FR-020).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentLifecycleEvent {
    SessionIdle,
    UserTypingOrSpeaking,
    ReasoningStarted,
    ToolExecutionStarted,
    WaitingForUserApproval,
    BuildOrTestsPassed,
    /// Rest `concerned` only; the kit's extra `sad` reaction is #2513 (plan, "Changes from the kit" 6).
    BuildOrTestsFailed,
    UnexpectedWarning,
    MergeCleanlyCompleted,
    AmbiguousOutput,
    InactivityTimeout,
    ManualRest {
        emotion: RestEmotion,
    },
    ManualReaction {
        emotion: ReactionEmotion,
        ttl_ms: Option<u64>,
    },
}

#[derive(Debug, Clone, Copy)]
struct ActiveReaction {
    emotion: ReactionEmotion,
    expires_at: Instant,
    ttl_ms: u64,
}

/// One Session's pose: a persistent rest emotion plus at most one decaying reaction. Time is
/// always passed in, so tests run on a virtual clock.
#[derive(Debug, Clone)]
pub struct AvatarStateMachine {
    agent_id: String,
    rest: RestEmotion,
    reaction: Option<ActiveReaction>,
    seq: u64,
    last: Option<AvatarStateEvent>,
}

impl AvatarStateMachine {
    pub fn new(agent_id: impl Into<String>) -> Self {
        Self {
            agent_id: agent_id.into(),
            rest: RestEmotion::Idle,
            reaction: None,
            seq: 0,
            last: None,
        }
    }

    pub fn agent_id(&self) -> &str {
        &self.agent_id
    }

    pub fn rest_emotion(&self) -> RestEmotion {
        self.rest
    }

    /// The last snapshot handed out, which is what `avatar.getState` returns after a reload.
    pub fn snapshot(&self) -> Option<&AvatarStateEvent> {
        self.last.as_ref()
    }

    /// `None` when the pose did not change (nothing is emitted for a repeated rest), except the
    /// very first event, which always emits so a late subscriber has a state to read.
    pub fn apply_at(
        &mut self,
        event: AgentLifecycleEvent,
        now: Instant,
    ) -> Option<AvatarStateEvent> {
        use AgentLifecycleEvent as E;
        match event {
            E::SessionIdle => self.set_rest(RestEmotion::Idle),
            E::UserTypingOrSpeaking => self.set_rest(RestEmotion::Listening),
            E::ReasoningStarted => self.set_rest(RestEmotion::Thinking),
            E::ToolExecutionStarted => self.set_rest(RestEmotion::Working),
            E::WaitingForUserApproval => self.set_rest(RestEmotion::Waiting),
            E::BuildOrTestsPassed => {
                self.rest = RestEmotion::Idle;
                self.set_reaction(ReactionEmotion::Excited, None, now);
            }
            E::BuildOrTestsFailed => self.set_rest(RestEmotion::Concerned),
            E::UnexpectedWarning => self.set_reaction(ReactionEmotion::Surprised, None, now),
            E::MergeCleanlyCompleted => {
                self.rest = RestEmotion::Idle;
                self.set_reaction(ReactionEmotion::Smug, None, now);
            }
            E::AmbiguousOutput => {
                self.rest = RestEmotion::Thinking;
                self.set_reaction(ReactionEmotion::Confused, None, now);
            }
            E::InactivityTimeout => self.set_rest(RestEmotion::Sleepy),
            E::ManualRest { emotion } => self.set_rest(emotion),
            E::ManualReaction { emotion, ttl_ms } => self.set_reaction(emotion, ttl_ms, now),
        }
        self.emit_if_changed(now)
    }

    /// Call on a timer: emits the return-to-rest snapshot once a reaction has run out.
    pub fn poll_expiry_at(&mut self, now: Instant) -> Option<AvatarStateEvent> {
        let expired = self.reaction.is_some_and(|rx| now >= rx.expires_at);
        if !expired {
            return None;
        }
        self.reaction = None;
        self.emit_if_changed(now)
    }

    fn set_rest(&mut self, rest: RestEmotion) {
        self.rest = rest;
        self.reaction = None;
    }

    fn set_reaction(&mut self, emotion: ReactionEmotion, ttl_override: Option<u64>, now: Instant) {
        let ttl_ms = ttl_override.unwrap_or_else(|| emotion.default_ttl_ms());
        self.reaction = Some(ActiveReaction {
            emotion,
            expires_at: now + Duration::from_millis(ttl_ms),
            ttl_ms,
        });
    }

    fn emit_if_changed(&mut self, now: Instant) -> Option<AvatarStateEvent> {
        let active = self.reaction.filter(|rx| now < rx.expires_at);
        let emotion: AvatarEmotion = active.map_or(self.rest.into(), |rx| rx.emotion.into());
        // A reaction always emits: re-raising one restarts its Rust-side timer and its pop.
        let unchanged = active.is_none()
            && self
                .last
                .as_ref()
                .is_some_and(|last| last.emotion == emotion && last.rest_emotion == self.rest);
        if unchanged {
            return None;
        }
        self.seq = self.seq.saturating_add(1);
        let event = AvatarStateEvent {
            agent_id: self.agent_id.clone(),
            emotion,
            rest_emotion: self.rest,
            frame_key: emotion.frame_key(),
            ttl_ms: active.map(|rx| rx.ttl_ms),
            seq: self.seq,
            reason: None,
        };
        self.last = Some(event.clone());
        Some(event)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::avatar::contract_emotion_to_frame;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn reaction_decays_cleanly_to_rest_state() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();

        let e1 = sm
            .apply_at(AgentLifecycleEvent::ToolExecutionStarted, t0)
            .unwrap();
        assert_eq!((e1.emotion, e1.seq), (AvatarEmotion::Working, 1));

        let e2 = sm
            .apply_at(AgentLifecycleEvent::BuildOrTestsPassed, t0 + ms(500))
            .unwrap();
        assert_eq!(e2.emotion, AvatarEmotion::Excited);
        assert_eq!(e2.rest_emotion, RestEmotion::Idle);
        assert_eq!((e2.ttl_ms, e2.seq), (Some(2_800), 2));

        assert!(sm.poll_expiry_at(t0 + ms(2_000)).is_none());
        let decay = sm
            .poll_expiry_at(t0 + ms(3_500))
            .expect("reaction expiry event");
        assert_eq!(
            (decay.emotion, decay.ttl_ms, decay.seq),
            (AvatarEmotion::Idle, None, 3)
        );
        assert!(
            sm.poll_expiry_at(t0 + ms(9_000)).is_none(),
            "expiry emits once"
        );
    }

    #[test]
    fn a_reaction_expires_exactly_at_its_ttl_through_poll() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();
        sm.apply_at(
            AgentLifecycleEvent::ManualReaction {
                emotion: ReactionEmotion::Sad,
                ttl_ms: Some(1_000),
            },
            t0,
        )
        .unwrap();
        assert!(sm.poll_expiry_at(t0 + ms(999)).is_none());
        let back = sm.poll_expiry_at(t0 + ms(1_000)).unwrap();
        assert_eq!(back.emotion, AvatarEmotion::Idle);
        assert_eq!(sm.snapshot(), Some(&back));
    }

    #[test]
    fn all_fourteen_emotions_emit_their_contract_frame() {
        let contract = contract_emotion_to_frame();
        let t0 = Instant::now();
        for emotion in AvatarEmotion::ALL {
            let mut sm = AvatarStateMachine::new("s1");
            let event = match emotion {
                AvatarEmotion::Idle => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Idle,
                },
                AvatarEmotion::Listening => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Listening,
                },
                AvatarEmotion::Thinking => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Thinking,
                },
                AvatarEmotion::Working => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Working,
                },
                AvatarEmotion::Waiting => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Waiting,
                },
                AvatarEmotion::Concerned => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Concerned,
                },
                AvatarEmotion::Sleepy => AgentLifecycleEvent::ManualRest {
                    emotion: RestEmotion::Sleepy,
                },
                AvatarEmotion::Happy => reaction(ReactionEmotion::Happy),
                AvatarEmotion::Excited => reaction(ReactionEmotion::Excited),
                AvatarEmotion::Amused => reaction(ReactionEmotion::Amused),
                AvatarEmotion::Smug => reaction(ReactionEmotion::Smug),
                AvatarEmotion::Confused => reaction(ReactionEmotion::Confused),
                AvatarEmotion::Sad => reaction(ReactionEmotion::Sad),
                AvatarEmotion::Surprised => reaction(ReactionEmotion::Surprised),
            };
            let emitted = sm.apply_at(event, t0).unwrap();
            assert_eq!(emitted.emotion, emotion);
            assert_eq!(emitted.frame_key, contract[&emotion], "{emotion:?}");
            assert_eq!(
                emitted.ttl_ms.is_some(),
                emotion.is_reaction(),
                "{emotion:?}"
            );
        }
    }

    fn reaction(emotion: ReactionEmotion) -> AgentLifecycleEvent {
        AgentLifecycleEvent::ManualReaction {
            emotion,
            ttl_ms: None,
        }
    }

    #[test]
    fn each_lifecycle_event_lands_on_its_mapped_rest_and_reaction() {
        use AgentLifecycleEvent as E;
        let cases = [
            (E::SessionIdle, RestEmotion::Idle, None),
            (E::UserTypingOrSpeaking, RestEmotion::Listening, None),
            (E::ReasoningStarted, RestEmotion::Thinking, None),
            (E::ToolExecutionStarted, RestEmotion::Working, None),
            (E::WaitingForUserApproval, RestEmotion::Waiting, None),
            (
                E::BuildOrTestsPassed,
                RestEmotion::Idle,
                Some(AvatarEmotion::Excited),
            ),
            (E::BuildOrTestsFailed, RestEmotion::Concerned, None),
            (
                E::UnexpectedWarning,
                RestEmotion::Idle,
                Some(AvatarEmotion::Surprised),
            ),
            (
                E::MergeCleanlyCompleted,
                RestEmotion::Idle,
                Some(AvatarEmotion::Smug),
            ),
            (
                E::AmbiguousOutput,
                RestEmotion::Thinking,
                Some(AvatarEmotion::Confused),
            ),
            (E::InactivityTimeout, RestEmotion::Sleepy, None),
        ];
        for (event, rest, shown_reaction) in cases {
            // Start from a rest that differs from the target so every row is a visible change.
            let start = if rest == RestEmotion::Sleepy {
                RestEmotion::Waiting
            } else {
                RestEmotion::Sleepy
            };
            let mut sm = AvatarStateMachine::new("s1");
            let t0 = Instant::now();
            sm.apply_at(E::ManualRest { emotion: start }, t0);
            let emitted = sm
                .apply_at(event, t0)
                .unwrap_or_else(|| panic!("{event:?} emitted nothing"));
            // A warning is a reaction only; the rest pose underneath stays what it was.
            let expected_rest = if event == E::UnexpectedWarning {
                start
            } else {
                rest
            };
            assert_eq!(emitted.rest_emotion, expected_rest, "{event:?}");
            assert_eq!(
                emitted.emotion,
                shown_reaction.unwrap_or_else(|| rest.into()),
                "{event:?}"
            );
            assert_eq!(
                emitted.ttl_ms.is_some(),
                shown_reaction.is_some(),
                "{event:?}"
            );
        }
    }

    #[test]
    fn seq_strictly_increases_across_mixed_events_and_starts_at_one() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();
        let mut seqs = Vec::new();
        for (i, event) in [
            AgentLifecycleEvent::ReasoningStarted,
            AgentLifecycleEvent::ToolExecutionStarted,
            AgentLifecycleEvent::BuildOrTestsPassed,
            AgentLifecycleEvent::UserTypingOrSpeaking,
            AgentLifecycleEvent::BuildOrTestsFailed,
            AgentLifecycleEvent::UnexpectedWarning,
        ]
        .into_iter()
        .enumerate()
        {
            seqs.extend(sm.apply_at(event, t0 + ms(i as u64 * 10)).map(|e| e.seq));
        }
        seqs.extend(sm.poll_expiry_at(t0 + ms(10_000)).map(|e| e.seq));
        assert_eq!(seqs, vec![1, 2, 3, 4, 5, 6, 7]);
    }

    #[test]
    fn an_unchanged_rest_emits_nothing_and_keeps_seq() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();
        let first = sm
            .apply_at(AgentLifecycleEvent::SessionIdle, t0)
            .expect("first state is always emitted");
        assert_eq!(first.seq, 1);
        assert!(sm
            .apply_at(AgentLifecycleEvent::SessionIdle, t0 + ms(5))
            .is_none());

        sm.apply_at(AgentLifecycleEvent::ToolExecutionStarted, t0 + ms(10))
            .unwrap();
        assert!(sm
            .apply_at(AgentLifecycleEvent::ToolExecutionStarted, t0 + ms(20))
            .is_none());
        let next = sm
            .apply_at(AgentLifecycleEvent::SessionIdle, t0 + ms(30))
            .unwrap();
        assert_eq!(next.seq, 3, "suppressed repeats do not consume a seq");
    }

    #[test]
    fn a_rest_event_clears_a_running_reaction_and_a_repeated_reaction_re_emits() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();
        sm.apply_at(AgentLifecycleEvent::UnexpectedWarning, t0)
            .unwrap();
        let again = sm
            .apply_at(AgentLifecycleEvent::UnexpectedWarning, t0 + ms(100))
            .unwrap();
        assert_eq!(again.ttl_ms, Some(1_900));

        let cleared = sm
            .apply_at(AgentLifecycleEvent::ReasoningStarted, t0 + ms(200))
            .unwrap();
        assert_eq!(
            (cleared.emotion, cleared.ttl_ms),
            (AvatarEmotion::Thinking, None)
        );
        assert!(
            sm.poll_expiry_at(t0 + ms(5_000)).is_none(),
            "the cleared reaction never expires later"
        );
    }

    #[test]
    fn no_emitted_payload_carries_a_reason() {
        let mut sm = AvatarStateMachine::new("s1");
        let t0 = Instant::now();
        let mut wires = Vec::new();
        for event in [
            AgentLifecycleEvent::ToolExecutionStarted,
            AgentLifecycleEvent::WaitingForUserApproval,
            AgentLifecycleEvent::BuildOrTestsFailed,
            AgentLifecycleEvent::MergeCleanlyCompleted,
        ] {
            wires.extend(
                sm.apply_at(event, t0)
                    .map(|e| serde_json::to_value(e).unwrap()),
            );
        }
        wires.extend(
            sm.poll_expiry_at(t0 + ms(60_000))
                .map(|e| serde_json::to_value(e).unwrap()),
        );
        assert_eq!(wires.len(), 5);
        assert!(wires.iter().all(|w| w.get("reason").is_none()));
    }
}
