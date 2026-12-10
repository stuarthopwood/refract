// Turns a Personal Agent Session's lifecycle signals into `avatar:state` snapshots (plan, "State
// mapping"). Signals carry no text, so no tool name, prompt or error can reach an event (FR-020).
// Time and the emitter are injected: tests run on a virtual clock into a recording sink.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::emotion::RestEmotion;
use super::event::AvatarStateEvent;
use super::state_machine::{AgentLifecycleEvent, AvatarStateMachine};
use crate::session::SessionStatus;

/// How long a Session stays silent before an idle character falls asleep.
pub const SLEEPY_AFTER: Duration = Duration::from_secs(300);

/// What the Session did, with the words left out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AvatarSignal {
    StatusChanged(SessionStatus),
    ToolRunning,
    Thinking,
    TurnError,
    /// The composer's draft went empty to non-empty (`true`) or back (`false`).
    UserActive(bool),
}

/// Receives each snapshot as it is produced. It runs under the driver's lock, to keep `seq` order on
/// the wire, so it must not call back into the driver.
pub type Emit = Arc<dyn Fn(&AvatarStateEvent) + Send + Sync>;

struct Pose {
    machine: AvatarStateMachine,
    /// The rest the Session itself implies, before typing or sleep are layered on.
    base: RestEmotion,
    working: bool,
    user_active: bool,
    sleepy: bool,
    last_signal: Instant,
}

impl Pose {
    fn apply(&mut self, signal: AvatarSignal) {
        match signal {
            AvatarSignal::StatusChanged(SessionStatus::Working) | AvatarSignal::Thinking => {
                self.working = true;
                self.base = RestEmotion::Thinking;
            }
            AvatarSignal::ToolRunning => {
                self.working = true;
                self.base = RestEmotion::Working;
            }
            AvatarSignal::StatusChanged(SessionStatus::NeedsYou) => {
                self.working = false;
                self.base = RestEmotion::Waiting;
            }
            AvatarSignal::StatusChanged(SessionStatus::Idle | SessionStatus::Stopped) => {
                self.working = false;
                // A failed turn ends in `idle`; the worry stays until the next `working`.
                if self.base != RestEmotion::Concerned {
                    self.base = RestEmotion::Idle;
                }
            }
            AvatarSignal::TurnError => {
                self.working = false;
                self.base = RestEmotion::Concerned;
            }
            AvatarSignal::UserActive(active) => self.user_active = active,
        }
    }

    /// Typing beats the Session's own rest unless it is working; sleep only takes an idle one, so a
    /// long silent tool run or an open approval never falls asleep.
    fn rest(&self) -> RestEmotion {
        if self.user_active && !self.working {
            RestEmotion::Listening
        } else if self.sleepy && self.base == RestEmotion::Idle {
            RestEmotion::Sleepy
        } else {
            self.base
        }
    }

    /// Only a rest that differs from the machine's (or the first event) is published, because a rest
    /// event also clears a live reaction: a repeated one must not cut a reaction short.
    fn publish(&mut self, now: Instant) -> Option<AvatarStateEvent> {
        let rest = self.rest();
        if rest == self.machine.rest_emotion() && self.machine.snapshot().is_some() {
            return None;
        }
        let event = match rest {
            RestEmotion::Idle => AgentLifecycleEvent::SessionIdle,
            RestEmotion::Listening => AgentLifecycleEvent::UserTypingOrSpeaking,
            RestEmotion::Thinking => AgentLifecycleEvent::ReasoningStarted,
            RestEmotion::Working => AgentLifecycleEvent::ToolExecutionStarted,
            RestEmotion::Waiting => AgentLifecycleEvent::WaitingForUserApproval,
            RestEmotion::Concerned => AgentLifecycleEvent::ManualRest {
                emotion: RestEmotion::Concerned,
            },
            RestEmotion::Sleepy => AgentLifecycleEvent::InactivityTimeout,
        };
        self.machine.apply_at(event, now)
    }
}

/// One pose per tracked Personal Agent Session. A Session that was never tracked is ignored, which
/// is how Project Sessions stay out.
pub struct AvatarDriver {
    emit: Emit,
    poses: Mutex<HashMap<String, Pose>>,
}

impl AvatarDriver {
    pub fn new(emit: Emit) -> Self {
        Self {
            emit,
            poses: Mutex::new(HashMap::new()),
        }
    }

    /// Starts tracking a Personal Agent Session; nothing is emitted until its first signal.
    pub fn track(&self, session_id: &str, now: Instant) {
        self.poses
            .lock()
            .expect("avatar poses mutex poisoned")
            .entry(session_id.to_owned())
            .or_insert_with(|| Pose {
                machine: AvatarStateMachine::new(session_id),
                base: RestEmotion::Idle,
                working: false,
                user_active: false,
                sleepy: false,
                last_signal: now,
            });
    }

    /// Stops tracking a Session that ended or was deleted; its pose and last snapshot are dropped.
    pub fn untrack(&self, session_id: &str) {
        self.poses
            .lock()
            .expect("avatar poses mutex poisoned")
            .remove(session_id);
    }

    pub fn is_tracked(&self, session_id: &str) -> bool {
        self.poses
            .lock()
            .expect("avatar poses mutex poisoned")
            .contains_key(session_id)
    }

    /// Any signal wakes a sleeping character, even one that changes nothing else.
    pub fn signal(&self, session_id: &str, signal: AvatarSignal, now: Instant) {
        let mut poses = self.poses.lock().expect("avatar poses mutex poisoned");
        let Some(pose) = poses.get_mut(session_id) else {
            return;
        };
        pose.last_signal = now;
        pose.sleepy = false;
        pose.apply(signal);
        if let Some(event) = pose.publish(now) {
            (self.emit)(&event);
        }
    }

    /// Call on a timer: puts silent idle Sessions to sleep and returns expired reactions to rest.
    pub fn tick(&self, now: Instant) {
        let mut poses = self.poses.lock().expect("avatar poses mutex poisoned");
        for pose in poses.values_mut() {
            if now.saturating_duration_since(pose.last_signal) >= SLEEPY_AFTER {
                pose.sleepy = true;
            }
            let event = match pose.publish(now) {
                Some(event) => Some(event),
                None => pose.machine.poll_expiry_at(now),
            };
            if let Some(event) = event {
                (self.emit)(&event);
            }
        }
    }

    /// The last snapshot, which is what `avatar.getState` returns; `None` before the first signal.
    pub fn state(&self, session_id: &str) -> Option<AvatarStateEvent> {
        self.poses
            .lock()
            .expect("avatar poses mutex poisoned")
            .get(session_id)
            .and_then(|pose| pose.machine.snapshot().cloned())
    }
}

#[cfg(test)]
#[path = "driver.test.rs"]
mod tests;
