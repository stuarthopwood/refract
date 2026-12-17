// How a Live conversation ends: release the microphone and socket together, then report once.
use super::errors::LiveFailure;
use super::session::{LiveEvent, LiveNoticeKind, LivePhase, LiveProvider};
use super::session_loop::{now_ms, End, Session, CLOSE_BUDGET};
use super::usage::{report, EndReason};

fn end_reason(end: &End) -> EndReason {
    match end {
        End::User => EndReason::User,
        End::Idle => EndReason::IdleTimeout,
        End::Limit => EndReason::Limit,
        End::Failed(_) => EndReason::Error,
    }
}

fn failure_event(session_id: String, failure: LiveFailure) -> LiveEvent {
    LiveEvent::Error {
        session_id,
        code: failure.code().to_owned(),
        message: failure.message(),
        can_use_local: false,
    }
}

impl Session {
    /// Releases the microphone and socket together inside the budget, then reports once.
    pub(super) async fn finish(mut self, end: End) {
        self.mic.open = false;
        let transport = self.transport.take();
        let audio = self.mic.audio.clone();
        let clock = self.deps.clock.clone();
        // `stop` bounds its own sidecar writes and capture confirmation; only the socket close is raced.
        self.player.close();
        audio.stop().await;
        if let Some(mut transport) = transport {
            tokio::select! {
                () = transport.close() => {}
                () = clock.sleep(CLOSE_BUDGET) => {}
            }
        }
        self.calls.abort_all();
        self.flush_turns().await;

        let session_id = self.params.session_id.clone();
        let reason = end_reason(&end);
        match end {
            End::User => {}
            End::Idle => self.emit(LiveEvent::Notice {
                session_id: session_id.clone(),
                kind: LiveNoticeKind::IdleTimeout,
                message: "The conversation ended after a long silence.".to_owned(),
            }),
            End::Limit => self.emit(LiveEvent::Notice {
                session_id: session_id.clone(),
                kind: LiveNoticeKind::Limit,
                message: "The Gemini Live session reached its limit.".to_owned(),
            }),
            End::Failed(failure) => self.emit(failure_event(session_id.clone(), failure)),
        }
        if let Some(sink) = &self.deps.usage {
            report(&**sink, self.tracker.finish(now_ms(), reason));
        }
        // Field access, not `self.emit`: finishing the tracker above partially moved `self`.
        self.deps.events.emit(LiveEvent::State {
            session_id,
            phase: LivePhase::Ended,
            provider: LiveProvider::Gemini,
        });
    }
}
