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
    failed_calls: Mutex<HashMap<String, FailedCall>>,
    started: Mutex<Vec<Started>>,
    finished: Mutex<Vec<String>>,
    cancelled: Mutex<Vec<String>>,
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

    fn fail_call(&self, text: &str, failed: FailedCall) {
        self.failed_calls
            .lock()
            .unwrap()
            .insert(text.to_owned(), failed);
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

    fn cancelled(&self) -> Vec<String> {
        self.cancelled.lock().unwrap().clone()
    }
}

/// Logs the request's text when its future is dropped before the request finished.
struct Cancelled<'a> {
    log: &'a Mutex<Vec<String>>,
    text: &'a str,
    done: bool,
}

impl Drop for Cancelled<'_> {
    fn drop(&mut self) {
        if !self.done {
            self.log.lock().unwrap().push(self.text.to_owned());
        }
    }
}

impl Synthesizer for FakeSynth {
    async fn render(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, FailedCall> {
        let mut watch = Cancelled {
            log: &self.cancelled,
            text,
            done: false,
        };
        self.started
            .lock()
            .unwrap()
            .push((model.to_owned(), voice.to_owned(), text.to_owned()));
        let gate = self.gates.lock().unwrap().get(text).cloned();
        if let Some(gate) = gate {
            gate.notified().await;
        }
        self.finished.lock().unwrap().push(text.to_owned());
        watch.done = true;
        let failed_call = self.failed_calls.lock().unwrap().get(text).cloned();
        if let Some(failed) = failed_call {
            return Err(failed);
        }
        if let Some(error) = self.failures.lock().unwrap().get(text).cloned() {
            return Err(FailedCall::unsent(error, model));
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
    let zero = rig.synth.gate("zero");
    let one = rig.synth.gate("one");

    let release = async {
        for gate in [&one, &zero] {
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
    assert_eq!(rig.synth.finished(), ["one", "zero", "two"]);
    assert_eq!(rig.player.indices(), [0, 1, 2]);
}

#[tokio::test(start_paused = true)]
async fn a_third_request_waits_until_the_first_one_has_finished() {
    let rig = Rig::new();
    let zero = rig.synth.gate("zero");
    let one = rig.synth.gate("one");
    let two = rig.synth.gate("two");

    let drive = async {
        settle().await;
        tokio::time::sleep(Duration::from_secs(60)).await;
        assert_eq!(rig.synth.started_texts(), ["zero", "one"]);
        zero.notify_one();
        settle().await;
        assert_eq!(rig.synth.started_texts(), ["zero", "one", "two"]);
        one.notify_one();
        two.notify_one();
        settle().await;
    };
    let (a, b, c, ()) = tokio::join!(
        rig.say("r", 0, "zero"),
        rig.say("r", 1, "one"),
        rig.say("r", 2, "two"),
        drive
    );

    assert!(a.is_ok() && b.is_ok() && c.is_ok());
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

#[test]
fn a_fresh_audition_id_keeps_the_prefix_the_renderer_routes_failures_on() {
    assert!(CloudSpeaker::fresh_audition_id().starts_with("audition-"));
}

#[tokio::test]
async fn a_failed_sentence_ends_its_reply_after_the_earlier_ones_played() {
    let rig = Rig::new();
    rig.synth.fail("one", GeminiError::Offline);

    rig.say("r", 0, "zero").await.unwrap();
    let failure = rig.say("r", 1, "one").await.unwrap_err();
    rig.say("r", 2, "two").await.unwrap();

    assert_eq!(
        failure,
        CloudSpeakError::Failed {
            error: GeminiError::Offline,
            model: "gemini-3.8-flash-tts".to_owned(),
            detail: FailureDetail::default(),
        }
    );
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
    assert_eq!(
        one,
        Err(CloudSpeakError::Failed {
            error: GeminiError::InvalidKey,
            model: "gemini-3.8-flash-tts".to_owned(),
            detail: FailureDetail::default(),
        })
    );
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

fn refused_call(status: u16, body: &str) -> FailedCall {
    let failure = TransportFailure::Http {
        status,
        body: body.to_owned(),
    };
    FailedCall::unsent(map_failure(&failure, KEY), "gemini-3.8-flash-tts")
        .with_detail(FailureDetail::from_failure(&failure, KEY))
}

#[tokio::test]
async fn a_refused_sentence_reaches_the_payload_with_its_model_status_and_reason() {
    let rig = Rig::new();
    let body = format!(r#"{{"error":{{"message":"Voice not allowed for {KEY}"}}}}"#);
    rig.synth.fail_call("zero", refused_call(500, &body));

    let error = rig.say("r", 0, "zero").await.unwrap_err();
    let payload = gemini_error_payload(&error, "r", "zero");

    assert_eq!(payload["model"], json!("gemini-3.8-flash-tts"));
    assert_eq!(payload["status"], json!(500));
    assert_eq!(payload["reason"], json!("Voice not allowed for <redacted>"));
    assert_eq!(
        payload["message"],
        json!(
            "Gemini returned an error (status 500). Model gemini-3.8-flash-tts. \
             Google said: Voice not allowed for <redacted>."
        )
    );
    assert!(!payload.to_string().contains(KEY));
}

#[tokio::test]
async fn a_refusal_without_a_status_or_reason_names_only_the_model() {
    let rig = Rig::new();
    rig.synth.fail("zero", GeminiError::Offline);

    let error = rig.say("r", 0, "zero").await.unwrap_err();
    let payload = gemini_error_payload(&error, "r", "zero");

    assert_eq!(payload["model"], json!("gemini-3.8-flash-tts"));
    assert!(payload.get("status").is_none());
    assert!(payload.get("reason").is_none());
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

#[tokio::test(start_paused = true)]
async fn a_sentence_dropped_before_its_turn_lets_the_later_ones_play_in_order() {
    let rig = Rig::new();
    let _never = rig.synth.gate("one");
    tokio::select! {
        biased;
        _ = rig.say("r", 1, "one") => panic!("the held sentence cannot finish"),
        () = settle() => {}
    }

    let (two, zero) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(rig.say("r", 2, "two"), rig.say("r", 0, "zero"))
    })
    .await
    .expect("a dropped sentence must not stall the ones after it");

    assert!(two.is_ok() && zero.is_ok());
    assert_eq!(rig.player.indices(), [0, 2]);
}

#[tokio::test(start_paused = true)]
async fn a_sentence_whose_predecessor_never_arrives_is_dropped_unplayed_and_passes_its_turn_on() {
    let rig = Rig::new();
    let started = tokio::time::Instant::now();

    rig.say("r", 2, "two").await.unwrap();
    let waited = started.elapsed();
    rig.say("r", 3, "three").await.unwrap();

    assert!(waited >= TURN_TIMEOUT);
    assert!(
        started.elapsed() < TURN_TIMEOUT * 2,
        "the next sentence takes the passed-on turn at once"
    );
    assert_eq!(rig.player.indices(), [3]);
    assert_eq!(rig.synth.started_texts(), ["three"]);
}

#[tokio::test(start_paused = true)]
async fn sentences_beyond_the_next_one_are_not_rendered_while_an_earlier_one_is_slow() {
    let rig = Rig::new();
    let zero = rig.synth.gate("zero");

    let drive = async {
        settle().await;
        tokio::time::sleep(Duration::from_secs(60)).await;
        assert_eq!(rig.synth.started_texts(), ["zero", "one"]);
        assert!(rig.player.played().is_empty());

        zero.notify_one();
        settle().await;
        settle().await;
        let mut started = rig.synth.started_texts();
        started.sort();
        assert_eq!(started, ["one", "three", "two", "zero"]);
    };
    let (a, b, c, d, ()) = tokio::join!(
        rig.say("r", 0, "zero"),
        rig.say("r", 1, "one"),
        rig.say("r", 2, "two"),
        rig.say("r", 3, "three"),
        drive
    );

    assert!(a.is_ok() && b.is_ok() && c.is_ok() && d.is_ok());
    assert_eq!(rig.player.indices(), [0, 1, 2, 3]);
}

#[tokio::test(start_paused = true)]
async fn live_idle_replies_are_all_kept_and_none_loses_its_place() {
    let rig = Rig::new();
    rig.say("keep", 0, "zero").await.unwrap();
    for n in 0..MAX_REPLIES + 8 {
        rig.say(&format!("other-{n}"), 0, "x").await.unwrap();
    }
    let started = tokio::time::Instant::now();

    rig.say("keep", 1, "one").await.unwrap();

    assert_eq!(
        rig.speaker.replies.lock().unwrap().live.len(),
        MAX_REPLIES + 9
    );
    assert!(started.elapsed() < TURN_TIMEOUT);
    let kept: Vec<u32> = rig
        .player
        .played()
        .iter()
        .filter(|(reply, _, _)| reply == "keep")
        .map(|(_, index, _)| *index)
        .collect();
    assert_eq!(kept, [0, 1]);
}

#[tokio::test(start_paused = true)]
async fn a_stopped_idle_reply_is_forgotten_to_make_room() {
    let rig = Rig::new();
    for n in 0..MAX_REPLIES {
        rig.say(&format!("other-{n}"), 0, "x").await.unwrap();
    }
    rig.speaker.stop_reply("other-0");

    rig.say("fresh", 0, "x").await.unwrap();

    let state = rig.speaker.replies.lock().unwrap();
    assert_eq!(state.live.len(), MAX_REPLIES);
    assert!(state.live.iter().all(|reply| reply.id != "other-0"));
}

#[tokio::test(start_paused = true)]
async fn a_sentence_for_an_evicted_stopped_reply_is_not_spoken() {
    let rig = Rig::new();
    rig.speaker.stop_reply("a");
    for n in 0..=MAX_REPLIES {
        rig.speaker.stop_reply(&format!("other-{n}"));
    }
    assert!(rig
        .speaker
        .replies
        .lock()
        .unwrap()
        .live
        .iter()
        .all(|reply| reply.id != "a"));

    rig.say("a", 0, "late").await.unwrap();

    assert!(rig.synth.started_texts().is_empty());
    assert!(rig.player.played().is_empty());
    assert!(!rig.speaker.stop_reply("a"));
}

#[tokio::test]
async fn a_failed_request_reaches_the_render_call_site_with_what_it_spent() {
    let rig = Rig::new();
    let spent = FailedCall {
        error: GeminiError::RateLimited {
            reason: "quota".to_owned(),
        },
        model: "gemini-3.8-flash-tts".to_owned(),
        audio_seconds: 1.5,
        usage_metadata: Some(json!({ "promptTokenCount": 9 })),
        detail: Default::default(),
    };
    rig.synth.fail_call("zero", spent.clone());

    let rendered = Reply::new("r")
        .render(&rig.synth, &target(), "zero", None)
        .await;
    let Some(Err(failed)) = rendered else {
        panic!("the failed request is returned as it came");
    };
    let reported = rig.say("r", 0, "zero").await.unwrap_err();

    assert_eq!(failed, spent);
    assert_eq!(reported, CloudSpeakError::from(spent));
}

#[tokio::test]
async fn a_full_reply_list_never_resets_a_reply_in_use() {
    let rig = Rig::new();
    let held = rig.synth.gate("hold");
    let churn = async {
        settle().await;
        for n in 0..MAX_REPLIES * 2 {
            rig.say(&format!("other-{n}"), 0, "x").await.unwrap();
        }
        assert!(
            rig.speaker.stop_reply("busy"),
            "the stop finds the live reply, not a new one"
        );
        assert!(!rig.speaker.stop_reply("busy"));
        held.notify_one();
        settle().await;
    };

    let (busy, ()) = tokio::join!(rig.say("busy", 0, "hold"), churn);

    assert!(busy.is_ok());
    assert!(rig
        .player
        .played()
        .iter()
        .all(|(reply, _, _)| reply != "busy"));
}

#[tokio::test(start_paused = true)]
async fn a_stop_drops_the_request_in_flight_without_waiting_for_it() {
    let rig = Rig::new();
    let _never = rig.synth.gate("one");
    let stop = async {
        settle().await;
        rig.speaker.stop_reply("r");
        settle().await;
    };

    let (one, ()) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(rig.say("r", 1, "one"), stop)
    })
    .await
    .expect("a stop must not wait for the request");

    assert!(one.is_ok());
    assert_eq!(rig.synth.cancelled(), ["one"]);
    assert!(rig.synth.finished().is_empty() && rig.player.played().is_empty());
}

#[tokio::test(start_paused = true)]
async fn a_stop_ends_a_sentence_still_waiting_for_its_turn() {
    let rig = Rig::new();
    let started = tokio::time::Instant::now();
    let stop = async {
        settle().await;
        rig.speaker.stop_reply("r");
        settle().await;
    };

    let (two, ()) = tokio::join!(rig.say("r", 2, "two"), stop);

    assert!(two.is_ok());
    assert!(started.elapsed() < TURN_TIMEOUT);
    assert!(rig.player.played().is_empty());
}

#[test]
fn only_one_audition_is_claimed_at_a_time() {
    let speaker = CloudSpeaker::new();

    let first = speaker.begin_audition().expect("nothing is playing");
    assert!(speaker.begin_audition().is_none());
    drop(first);

    assert!(speaker.begin_audition().is_some());
}

#[test]
fn every_sentence_and_audition_shares_one_transport() {
    let speaker = CloudSpeaker::new();

    let first = speaker.transport().unwrap();
    let second = speaker.transport().unwrap();

    assert!(Arc::ptr_eq(&first, &second));
}
