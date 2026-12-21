//! Spoken replies whose audio Gemini made (protocol version 3): the PCM goes to the sidecar's
//! player instead of text going to its speech model, through the same reply bookkeeping.

use super::{recording_active, SpeakManager};
use crate::voice::error::VoiceError;
use crate::voice::gemini::audio::AudioClip;
use crate::voice::sidecar::CloudAudioError;
use crate::voice::spawn::Spawner;

impl<S: Spawner> SpeakManager<S> {
    /// Plays one sentence of Gemini audio. Resolves once it is sent, not once it is played; a
    /// sentence of a stopped or failed reply, or one that repeats an index, resolves unspoken.
    /// The speech model is never loaded for it.
    pub async fn speak_audio(
        &self,
        session_id: String,
        reply_id: String,
        index: u32,
        clip: &AudioClip,
        enabled: bool,
    ) -> Result<(), VoiceError> {
        let _turn = self.gate.lock().await;
        self.precheck(&session_id, enabled).await?;
        let client = {
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(recording_active());
            }
            if !state.speech.admit(&reply_id, index) {
                return Ok(());
            }
            if state.process.is_none() {
                if let Err(error) = self.inner.launch(state) {
                    return Err(self.give_up_locked(state, &reply_id, error));
                }
            }
            if let Some(idle) = state.idle.take() {
                idle.abort();
            }
            let process = state.process.as_ref().expect("launched above");
            std::sync::Arc::clone(&process.client)
        };

        let samples: Vec<i16> = clip
            .pcm
            .chunks_exact(2)
            .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        {
            let mut guard = self.inner.lock();
            let state = &mut *guard;
            if state.active.is_some() {
                return Err(self.give_up_locked(state, &reply_id, recording_active()));
            }
            if state.speech.is_dead(&reply_id) {
                return Ok(());
            }
            state.speech.register(&session_id, &reply_id, index);
        }
        let sent = client
            .play_audio(&reply_id, index, clip.sample_rate, &samples, || {
                !self.inner.lock().speech.is_dead(&reply_id)
            })
            .await;
        match sent {
            Ok(id) => self.inner.lock().speech.assign(id),
            Err(error) => {
                self.inner.lock().speech.unregister_unassigned();
                return Err(self.give_up(&reply_id, voice_error(error)));
            }
        }
        // A stop that landed between the check and the send found this sentence unsent; silence
        // only this reply so a stop aimed at it cannot cut another one off.
        if self.inner.lock().speech.is_dead(&reply_id) {
            self.inner.silence(Some(&reply_id)).await;
        }
        Ok(())
    }
}

/// The IPC layer asks the gemini side about an outdated sidecar; here it is only a failed reply.
fn voice_error(error: CloudAudioError) -> VoiceError {
    match error {
        CloudAudioError::Voice(error) => error,
        outdated @ CloudAudioError::Outdated => VoiceError::Internal(outdated.to_string()),
    }
}
