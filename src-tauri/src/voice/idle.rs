//! The idle timer that stops the sidecar two minutes after the last recording or sentence.

use std::sync::Arc;
use std::time::Duration;

use super::manager::{Inner, State};
use super::spawn::Spawner;

pub const IDLE_SHUTDOWN: Duration = Duration::from_secs(120);
/// How long a sidecar that was told to shut down gets before it is killed.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);

impl<S: Spawner> Inner<S> {
    /// Arms the idle timer when a sidecar is up; a later start cancels it.
    pub(super) fn arm_idle(self: &Arc<Self>, state: &mut State<S::Writer>) {
        if let Some(idle) = state.idle.take() {
            idle.abort();
        }
        if state.process.is_some() {
            state.idle = Some(tokio::spawn(Arc::clone(self).idle_shutdown()));
        }
    }

    async fn idle_shutdown(self: Arc<Self>) {
        tokio::time::sleep(IDLE_SHUTDOWN).await;
        let running = {
            let mut state = self.lock();
            if state.active.is_some() || state.speech.busy() || state.live_holds > 0 {
                return;
            }
            state.idle = None;
            state.process.take()
        };
        if let Some(running) = running {
            let _ = running.client.shutdown().await;
            // The sidecar exits on its own; the guard kills it if it does not.
            let _ = tokio::time::timeout(SHUTDOWN_GRACE, running.pump).await;
            drop(running.guard);
        }
    }
}
