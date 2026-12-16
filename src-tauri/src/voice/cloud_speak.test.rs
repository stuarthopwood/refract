use std::collections::HashMap;
use std::sync::Mutex;

use tokio::sync::Notify;

use super::*;
use crate::voice::gemini::errors::{map_failure, TransportFailure};

const KEY: &str = "sk-secret-key-123";

type Started = (String, String, String);

#[derive(Default)]
struct FakeSynth {
    gates: Mutex<HashMap<String, Arc<Notify>>>,
    failures: Mutex<HashMap<String, GeminiError>>,
    started: Mutex<Vec<Started>>,
    finished: Mutex<Vec<String>>,
}

impl FakeSynth {
    fn gate(&self, text: &str) -> Arc<Notify> {
        let gate = Arc::new(Notify::new());
        self.gates
            .lock()
            .unwrap()
            .insert(text.to_owned(), Arc::clone(&gate));
        gate
    }

    fn fail(&self, text: &str, error: GeminiError) {
        self.failures.lock().unwrap().insert(text.to_owned(), error);
    }

    fn started_texts(&self) -> Vec<String> {
        self.started
            .lock()
            .unwrap()
            .iter()
            .map(|(_, _, text)| text.clone())
            .collect()
    }

    fn voices(&self) -> Vec<String> {
        self.started
            .lock()
            .unwrap()
            .iter()
            .map(|(_, voice, _)| voice.clone())
            .collect()
    }

    fn finished(&self) -> Vec<String> {
        self.finished.lock().unwrap().clone()
    }
}

impl Synthesizer for FakeSynth {
    async fn render(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, GeminiError> {
        self.started
            .lock()
            .unwrap()
            .push((model.to_owned(), voice.to_owned(), text.to_owned()));
        let gate = self.gates.lock().unwrap().get(text).cloned();
        if let Some(gate) = gate {
            gate.notified().await;
        }
        self.finished.lock().unwrap().push(text.to_owned());
        if let Some(error) = self.failures.lock().unwrap().get(text).cloned() {
            return Err(error);
        }
        let clip = AudioClip::new(24_000, vec![0; 4]).unwrap();
        Ok(SpeechAudio {
            model: model.to_owned(),
            audio_seconds: clip.seconds(),
            clip,
            usage_metadata: None,
        })
    }
}

#[derive(Default)]
struct FakePlayer {
    played: Mutex<Vec<(String, u32, String)>>,
    refusal: Mutex<Option<VoiceError>>,
}

impl FakePlayer {
    fn played(&self) -> Vec<(String, u32, String)> {
        self.played.lock().unwrap().clone()
    }

    fn indices(&self) -> Vec<u32> {
        self.played().iter().map(|(_, index, _)| *index).collect()
    }
}

impl ClipPlayer for FakePlayer {
    async fn play(&self, request: &SentenceRequest, _clip: &AudioClip) -> Result<(), VoiceError> {
        if let Some(error) = self.refusal.lock().unwrap().clone() {
            return Err(error);
        }
        self.played.lock().unwrap().push((
            request.reply_id.clone(),
            request.index,
            request.text.clone(),
        ));
        Ok(())
    }
}

fn target() -> SpeechTarget {
    SpeechTarget {
        model: "gemini-3.8-flash-tts".to_owned(),
        voice: None,
    }
}

fn sentence(reply: &str, index: u32, text: &str) -> SentenceRequest {
    SentenceRequest {
        session_id: "personal".to_owned(),
        reply_id: reply.to_owned(),
        index,
        text: text.to_owned(),
        enabled: true,
    }
}

async fn settle() {
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
}

struct Rig {
    speaker: CloudSpeaker,
    synth: FakeSynth,
    player: FakePlayer,
}

impl Rig {
    fn new() -> Self {
        Self {
            speaker: CloudSpeaker::new(),
            synth: FakeSynth::default(),
            player: FakePlayer::default(),
        }
    }

    async fn say(&self, reply: &str, index: u32, text: &str) -> Result<(), CloudSpeakError> {
        self.speaker
            .speak_sentence_cloud(
                &self.synth,
                &self.player,
                &target(),
                &sentence(reply, index, text),
            )
            .await
    }
}

#[tokio::test]
async fn sentences_finished_out_of_order_still_play_in_order() {
    let rig = Rig::new();
    let gates: Vec<_> = ["zero", "one", "two"]
        .iter()
        .map(|text| (*text, rig.synth.gate(text)))
        .collect();

    let release = async {
        for text in ["two", "one", "zero"] {
            let (_, gate) = gates.iter().find(|(name, _)| *name == text).unwrap();
            gate.notify_one();
            settle().await;
        }
    };
    let (a, b, c, ()) = tokio::join!(
        rig.say("r", 0, "zero"),
        rig.say("r", 1, "one"),
        rig.say("r", 2, "two"),
        release
    );

    assert!(a.is_ok() && b.is_ok() && c.is_ok());
    assert_eq!(rig.synth.finished(), ["two", "one", "zero"]);
    assert_eq!(rig.player.indices(), [0, 1, 2]);
}

#[tokio::test]
async fn a_stop_mid_reply_leaves_no_further_synthesis_or_audio() {
    let rig = Rig::new();
    rig.say("r", 0, "zero").await.unwrap();
    let held = rig.synth.gate("one");

    let stop = async {
        settle().await;
        rig.speaker.stop_reply("r");
        held.notify_one();
        settle().await;
    };
    let (in_flight, ()) = tokio::join!(rig.say("r", 1, "one"), stop);
    rig.say("r", 2, "two").await.unwrap();

    assert!(in_flight.is_ok());
    assert_eq!(rig.player.indices(), [0]);
    assert_eq!(rig.synth.started_texts(), ["zero", "one"]);
}

#[tokio::test]
async fn barge_in_stops_every_reply_and_the_next_reply_still_plays() {
    let rig = Rig::new();
    rig.say("r", 0, "zero").await.unwrap();
    rig.say("other", 0, "other zero").await.unwrap();
    let held = rig.synth.gate("one");

    let barge_in = async {
        settle().await;
        rig.speaker.stop_all();
        held.notify_one();
        settle().await;
    };
    let (in_flight, ()) = tokio::join!(rig.say("r", 1, "one"), barge_in);
    rig.say("r", 2, "two").await.unwrap();
    rig.say("other", 1, "other one").await.unwrap();
    rig.say("fresh", 0, "fresh zero").await.unwrap();

    assert!(in_flight.is_ok());
    assert_eq!(
        rig.player.played(),
        [
            ("r".to_owned(), 0, "zero".to_owned()),
            ("other".to_owned(), 0, "other zero".to_owned()),
            ("fresh".to_owned(), 0, "fresh zero".to_owned()),
        ]
    );
    assert_eq!(
        rig.synth.started_texts(),
        ["zero", "other zero", "one", "fresh zero"]
    );
}

#[tokio::test]
async fn a_reply_stopped_before_its_first_sentence_is_never_synthesised() {
    let rig = Rig::new();
    rig.speaker.stop_reply("r");

    rig.say("r", 0, "zero").await.unwrap();

    assert!(rig.synth.started_texts().is_empty());
    assert!(rig.player.played().is_empty());
}

#[tokio::test]
async fn an_audition_plays_the_sample_under_a_fresh_reply_id_with_the_chosen_voice() {
    let rig = Rig::new();
    let first = CloudSpeaker::fresh_audition_id();
    let second = CloudSpeaker::fresh_audition_id();
    let puck = SpeechTarget {
        voice: Some("Puck".to_owned()),
        ..target()
    };

    rig.speaker
        .audition(&rig.synth, &rig.player, &puck, "personal", &first)
        .await
        .unwrap();
    rig.speaker
        .audition(&rig.synth, &rig.player, &target(), "personal", &second)
        .await
        .unwrap();

    assert_ne!(first, second);
    assert_eq!(
        rig.player.played(),
        [
            (first, 0, AUDITION_SAMPLE.to_owned()),
            (second, 0, AUDITION_SAMPLE.to_owned()),
        ]
    );
    assert_eq!(rig.synth.voices(), ["Puck", DEFAULT_REPLIES_VOICE]);
}

#[tokio::test]
async fn a_failed_sentence_ends_its_reply_after_the_earlier_ones_played() {
    let rig = Rig::new();
    rig.synth.fail("one", GeminiError::Offline);

    rig.say("r", 0, "zero").await.unwrap();
    let failure = rig.say("r", 1, "one").await.unwrap_err();
    rig.say("r", 2, "two").await.unwrap();

    assert_eq!(failure, CloudSpeakError::Gemini(GeminiError::Offline));
    assert_eq!(rig.player.indices(), [0]);
    assert_eq!(rig.synth.started_texts(), ["zero", "one"]);
}

#[tokio::test]
async fn a_failure_that_finishes_early_waits_for_the_earlier_sentence_to_play() {
    let rig = Rig::new();
    rig.synth.fail("one", GeminiError::InvalidKey);
    let held = rig.synth.gate("zero");

    let release = async {
        settle().await;
        held.notify_one();
        settle().await;
    };
    let (zero, one, ()) = tokio::join!(rig.say("r", 0, "zero"), rig.say("r", 1, "one"), release);

    assert!(zero.is_ok());
    assert_eq!(one, Err(CloudSpeakError::Gemini(GeminiError::InvalidKey)));
    assert_eq!(rig.player.indices(), [0]);
}

#[tokio::test]
async fn a_player_refusal_is_the_sentences_error_and_ends_the_reply() {
    let rig = Rig::new();
    let refusal = VoiceError::AudioOutputUnavailable("No speaker.".to_owned());
    *rig.player.refusal.lock().unwrap() = Some(refusal.clone());

    let failure = rig.say("r", 0, "zero").await.unwrap_err();
    *rig.player.refusal.lock().unwrap() = None;
    rig.say("r", 1, "one").await.unwrap();

    assert_eq!(failure, CloudSpeakError::Voice(refusal));
    assert!(rig.player.played().is_empty());
}

#[tokio::test]
async fn an_empty_sentence_takes_its_turn_without_a_request() {
    let rig = Rig::new();

    rig.say("r", 0, "  ").await.unwrap();
    rig.say("r", 1, "one").await.unwrap();

    assert_eq!(rig.synth.started_texts(), ["one"]);
    assert_eq!(rig.player.indices(), [1]);
}

#[test]
fn every_error_maps_to_the_event_payload() {
    let cases: Vec<(CloudSpeakError, &str)> = vec![
        (GeminiError::MissingKey.into(), "gemini_missing_key"),
        (GeminiError::InvalidKey.into(), "gemini_invalid_key"),
        (GeminiError::Offline.into(), "gemini_offline"),
        (
            GeminiError::RateLimited {
                reason: "quota".to_owned(),
            }
            .into(),
            "gemini_rate_limited",
        ),
        (
            GeminiError::CustomVoiceUnavailable.into(),
            "gemini_custom_voice_unavailable",
        ),
        (
            GeminiError::SidecarOutdated.into(),
            "gemini_sidecar_outdated",
        ),
        (GeminiError::UnreadableAudio.into(), "gemini_error"),
        (
            VoiceError::AudioOutputUnavailable("No speaker.".to_owned()).into(),
            "audio_output_unavailable",
        ),
    ];

    for (error, code) in cases {
        let error: CloudSpeakError = error;
        let payload = gemini_error_payload(&error, "reply-1", "Hello there.");
        assert_eq!(
            payload,
            json!({
                "mode": "replies",
                "code": code,
                "message": error.to_string(),
                "replyId": "reply-1",
                "text": "Hello there.",
            })
        );
    }
}

#[tokio::test]
async fn the_key_never_reaches_the_event_payload() {
    let rig = Rig::new();
    let limited = map_failure(
        &TransportFailure::Http {
            status: 429,
            body: format!(r#"{{"error":{{"message":"quota for {KEY} used"}}}}"#),
        },
        KEY,
    );
    rig.synth.fail("zero", limited);

    let error = rig.say("r", 0, "zero").await.unwrap_err();
    let payload = gemini_error_payload(&error, "r", "zero").to_string();

    assert!(payload.contains("gemini_rate_limited"));
    assert!(!payload.contains(KEY));
    assert!(!format!("{error:?}").contains(KEY));
}
