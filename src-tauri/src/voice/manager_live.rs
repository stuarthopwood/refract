// Hands the running sidecar to a Gemini Live conversation and keeps the idle timer from stopping it.
use std::sync::Arc;

use super::error::VoiceError;
use super::gemini::live::clock::BoxFuture;
use super::gemini::live::sidecar_audio::{LiveCommand, SidecarPort};
use super::manager::{Inner, VoiceManager};
use super::sidecar::SidecarClient;
use super::spawn::Spawner;

/// Counts one Live conversation as using the sidecar until it is dropped.
struct LiveLease<S: Spawner> {
    inner: Arc<Inner<S>>,
}

impl<S: Spawner> Drop for LiveLease<S> {
    fn drop(&mut self) {
        let mut guard = self.inner.lock();
        let state = &mut *guard;
        state.live_holds = state.live_holds.saturating_sub(1);
        if state.live_holds == 0 {
            self.inner.arm_idle(state);
        }
    }
}

/// The sidecar's command pipe plus the lease that keeps it alive while Live uses it.
struct HeldPort<S: Spawner> {
    client: Arc<SidecarClient<S::Writer>>,
    _lease: LiveLease<S>,
}

impl<S: Spawner> SidecarPort for HeldPort<S> {
    fn send(&self, command: LiveCommand) -> BoxFuture<'_, Result<u64, VoiceError>> {
        self.client.send(command)
    }
}

impl<S: Spawner> VoiceManager<S> {
    /// The sidecar, launched if it is not running. It stays up until the returned port is dropped.
    pub fn live_port(&self) -> Result<Arc<dyn SidecarPort>, VoiceError> {
        let inner = self.inner();
        let client = {
            let mut guard = inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(VoiceError::RecordingActive(
                    "Finish the recording before starting a Live conversation".to_owned(),
                ));
            }
            if state.process.is_none() {
                inner.launch(state)?;
            }
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            state.live_holds += 1;
            let process = state.process.as_ref().expect("launched above");
            Arc::clone(&process.client)
        };
        Ok(Arc::new(HeldPort {
            client,
            _lease: LiveLease { inner },
        }))
    }
}
