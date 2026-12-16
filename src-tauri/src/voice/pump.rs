//! Reads one sidecar's events and ends the recording when the sidecar fails or exits.

use std::sync::Arc;

use tokio::sync::mpsc::UnboundedReceiver;

use super::error::VoiceError;
use super::gemini::live::sidecar_audio::live_route;
use super::manager::Inner;
use super::sidecar::SidecarEvent;
use super::spawn::Spawner;

impl<S: Spawner> Inner<S> {
    pub(super) async fn pump(
        self: Arc<Self>,
        generation: u64,
        mut events: UnboundedReceiver<SidecarEvent>,
    ) {
        while let Some(event) = events.recv().await {
            // Live audio has its own subscriber; every event is offered, it keeps the ones it needs.
            live_route().deliver(&event);
            let consumed = self.on_speech_event(generation, &event);
            match event {
                SidecarEvent::Error { error, .. } if !consumed => {
                    let mut guard = self.lock();
                    let state = &mut *guard;
                    if state
                        .process
                        .as_ref()
                        .is_some_and(|p| p.generation == generation)
                    {
                        self.fail_active(state, error);
                        self.arm_idle(state);
                    }
                }
                SidecarEvent::Exited => break,
                SidecarEvent::Ready { .. }
                | SidecarEvent::Transcript { .. }
                | SidecarEvent::SpeakStarted { .. }
                | SidecarEvent::SpeakDone { .. }
                | SidecarEvent::AudioChunk { .. }
                | SidecarEvent::AudioEnd { .. }
                | SidecarEvent::Error { .. } => {}
            }
        }
        let mut guard = self.lock();
        let state = &mut *guard;
        if state
            .process
            .as_ref()
            .is_some_and(|p| p.generation == generation)
        {
            state.process = None;
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            let error = VoiceError::Internal("The speech sidecar stopped unexpectedly".to_owned());
            self.fail_active(state, error);
        }
    }
}
