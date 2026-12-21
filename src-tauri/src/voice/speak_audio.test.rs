use super::*;
use crate::voice::gemini::audio::AudioClip;

/// Samples in one full chunk: `AUDIO_CHUNK_BYTES` is bytes, a sample is two.
const CHUNK_SAMPLES: usize = refract_voice::protocol::AUDIO_CHUNK_BYTES / 2;

fn clip(samples: usize) -> AudioClip {
    AudioClip::new(24_000, vec![0x34; samples * 2]).unwrap()
}

impl Harness {
    async fn send_audio(
        &self,
        reply: &str,
        index: u32,
        clip: &AudioClip,
    ) -> Result<(), VoiceError> {
        self.speak
            .speak_audio("personal".to_owned(), reply.to_owned(), index, clip, true)
            .await
    }

    async fn say_audio(&self, reply: &str, index: u32, clip: &AudioClip) -> Result<(), VoiceError> {
        let result = self.send_audio(reply, index, clip).await;
        settle().await;
        result
    }
}

#[tokio::test(start_paused = true)]
async fn gemini_audio_plays_in_sentence_order_without_loading_the_speech_model() {
    let h = harness();

    h.say_audio("r", 0, &clip(100)).await.unwrap();
    h.say_audio("r", 1, &clip(100)).await.unwrap();
    h.say_audio("r", 1, &clip(100)).await.unwrap();

    assert_eq!(h.names(), ["play:r:0:0", "play:r:1:0"]);
    assert_eq!(h.spawns(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_long_sentence_goes_out_as_numbered_chunks_before_the_next_sentence() {
    let h = harness();

    h.say_audio("r", 0, &clip(CHUNK_SAMPLES * 2 + 10))
        .await
        .unwrap();
    h.say_audio("r", 1, &clip(10)).await.unwrap();

    assert_eq!(
        h.names(),
        ["play:r:0:0", "play:r:0:1", "play:r:0:2", "play:r:1:0"]
    );
}

#[tokio::test(start_paused = true)]
async fn a_local_sentence_after_gemini_audio_still_loads_the_model_first() {
    let h = harness();

    h.say_audio("r", 0, &clip(10)).await.unwrap();
    h.say("r", 1).await.unwrap();

    assert_eq!(h.names(), ["play:r:0:0", "loadTts", "speak:r:1"]);
}

#[tokio::test(start_paused = true)]
async fn a_stopped_reply_sends_no_more_audio_and_a_new_reply_plays() {
    let h = harness();
    h.say_audio("r", 0, &clip(10)).await.unwrap();

    h.speak.stop_speaking().await;
    settle().await;
    h.say_audio("r", 1, &clip(CHUNK_SAMPLES * 2)).await.unwrap();

    assert_eq!(h.names(), ["play:r:0:0", "speakStop"]);

    h.say_audio("s", 0, &clip(10)).await.unwrap();

    assert_eq!(h.names(), ["play:r:0:0", "speakStop", "play:s:0:0"]);
}

#[tokio::test(start_paused = true)]
async fn an_outdated_sidecar_fails_the_reply_once_and_sends_no_audio() {
    let h = harness();
    h.say_audio("r", 0, &clip(10)).await.unwrap();
    h.inject(Event::SpeakDone {
        reply_id: "r".to_owned(),
        index: 0,
        reason: SpeakDoneReason::Finished,
        audio_ms: 1,
        infer_ms: 1,
    })
    .await;
    h.send_to_latest(Inject::Raw(
        r#"{"v":2,"type":"level","rms":0.1}"#.to_owned(),
    ));
    settle().await;

    let refused = h.say_audio("s", 0, &clip(10)).await;

    assert!(
        matches!(&refused, Err(VoiceError::Internal(message)) if message.contains("out of date")),
        "{refused:?}"
    );
    assert_eq!(h.count("play:s:0:0"), 0);
}

#[tokio::test(start_paused = true)]
async fn gemini_audio_during_a_recording_is_refused_and_not_sent() {
    let h = harness();
    h.voice
        .start_recording("personal".to_owned(), true)
        .await
        .unwrap();
    settle().await;

    let refused = h.say_audio("r", 0, &clip(10)).await;

    assert!(matches!(refused, Err(VoiceError::RecordingActive(_))));
    assert_eq!(h.count("play:r:0:0"), 0);
}

#[tokio::test(start_paused = true)]
async fn gemini_audio_for_a_project_session_is_refused() {
    let h = harness();

    let refused = h
        .speak
        .speak_audio("project".to_owned(), "r".to_owned(), 0, &clip(10), true)
        .await;

    assert!(matches!(refused, Err(VoiceError::NotPersonalAgent(_))));
    assert_eq!(h.spawns(), 0);
}

/// A reply that fails while its sentence is still being written dies alone; the late-stop cleanup
/// that follows must not drop another reply's queued audio. The write is held so the refusal
/// lands while it is in flight.
#[tokio::test(start_paused = true)]
async fn a_reply_that_fails_mid_send_is_silenced_without_cutting_off_another() {
    let h = harness();
    h.send_audio("s", 0, &clip(10)).await.unwrap();
    h.logged("play:s:0:0").await;
    h.hold_next_write();

    let audio = clip(10);
    let failing = h.send_audio("r", 0, &audio);
    let refusal = async {
        h.write_held().await;
        h.send_to_latest(Inject::Event(Event::Error {
            id: Some(9_999),
            code: ErrorCode::Internal,
            message: "refused".to_owned(),
        }));
        h.error_reported().await;
        h.release_write();
    };
    let bound = std::time::Duration::from_secs(5);
    let joined = tokio::time::timeout(bound, async { tokio::join!(failing, refusal) });
    let (sent, ()) = joined
        .await
        .expect("r's send never finished after the refusal");
    sent.unwrap();
    assert_eq!(h.count("speakStop"), 0);

    h.send_audio("s", 1, &clip(10)).await.unwrap();
    h.logged("play:s:1:0").await;

    assert_eq!(h.count("play:s:1:0"), 1);
}
