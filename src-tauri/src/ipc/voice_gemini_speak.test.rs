use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::voice::{CustomVoice, CustomVoiceStatus};
use crate::store::settings::SettingsStore;
use crate::voice::cloud_speak::AUDITION_SAMPLE;
use crate::voice::error::VoiceError;
use crate::voice::gemini::audio::AudioClip;
use crate::voice::gemini::errors::FailedCall;
use crate::voice::gemini::key_store::{KeyStore, KeyStoreError};
use crate::voice::gemini::speech::SpeechAudio;
use crate::voice::gemini::VoiceProvider;
use std::sync::{Arc, Mutex as StdMutex};
use tokio::sync::Mutex as AsyncMutex;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

async fn make_state_with(keys: Arc<dyn KeyStore>) -> AppState {
    make_state_in(keys, None).await
}

async fn make_state_in(keys: Arc<dyn KeyStore>, settings_file: Option<&str>) -> AppState {
    let dir =
        crate::test_scratch::path(format!("refract-voice-speak-ipc-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    if let Some(raw) = settings_file {
        std::fs::write(dir.join("settings.json"), raw).expect("write settings.json");
    }
    let registry = Arc::new(AsyncMutex::new(
        RegistryStore::open(&dir).await.expect("open registry"),
    ));
    let settings = Arc::new(AsyncMutex::new(
        SettingsStore::open(&dir).await.expect("open settings"),
    ));
    let app_handle: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        data_dir: dir,
        voice: crate::voice::test_support::inert(),
        key_store: keys,
        registry,
        settings,
        app_handle,
        session_manager,
    }
}

async fn make_state() -> AppState {
    make_state_with(crate::voice::test_support::memory_keys()).await
}

fn put_key(state: &AppState) {
    state.key_store.set(&ApiKey::new(SECRET).unwrap()).unwrap();
}

async fn choose(state: &AppState, provider: Option<VoiceProvider>) {
    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Replies, provider)
        .await
        .unwrap();
}

struct BrokenKeys;

impl KeyStore for BrokenKeys {
    fn get(&self) -> Result<Option<ApiKey>, KeyStoreError> {
        Err(KeyStoreError)
    }
    fn set(&self, _key: &ApiKey) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }
    fn clear(&self) -> Result<(), KeyStoreError> {
        Err(KeyStoreError)
    }
}

#[derive(Default)]
struct FakeSynth {
    started: StdMutex<Vec<(String, String, String)>>,
    failure: StdMutex<Option<GeminiError>>,
    failed_call: StdMutex<Option<FailedCall>>,
}

impl FakeSynth {
    fn failing(error: GeminiError) -> Self {
        let synth = Self::default();
        *synth.failure.lock().unwrap() = Some(error);
        synth
    }

    fn failing_call(failed: FailedCall) -> Self {
        let synth = Self::default();
        *synth.failed_call.lock().unwrap() = Some(failed);
        synth
    }

    fn texts(&self) -> Vec<String> {
        self.started
            .lock()
            .unwrap()
            .iter()
            .map(|(_, _, text)| text.clone())
            .collect()
    }
}

impl Synthesizer for FakeSynth {
    async fn render(
        &self,
        model: &str,
        voice: &str,
        text: &str,
    ) -> Result<SpeechAudio, FailedCall> {
        self.started
            .lock()
            .unwrap()
            .push((model.to_owned(), voice.to_owned(), text.to_owned()));
        if let Some(failed) = self.failed_call.lock().unwrap().clone() {
            return Err(failed);
        }
        if let Some(error) = self.failure.lock().unwrap().clone() {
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
    played: StdMutex<Vec<(String, u32, String)>>,
}

impl ClipPlayer for FakePlayer {
    async fn play(&self, request: &SentenceRequest, _clip: &AudioClip) -> Result<(), VoiceError> {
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
        model: DEFAULT_REPLIES_MODEL.to_owned(),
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

fn collector() -> (Arc<StdMutex<Vec<Value>>>, impl Fn(Value)) {
    let events = Arc::new(StdMutex::new(Vec::new()));
    let sink = events.clone();
    (events, move |payload| sink.lock().unwrap().push(payload))
}

#[tokio::test]
async fn replies_take_the_gemini_route_with_the_chosen_model_and_voice_when_it_resolves() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    {
        let mut settings = state.settings.lock().await;
        settings
            .set_voice_model(VoiceMode::Replies, Some("gemini-9-tts".to_owned()))
            .await
            .unwrap();
        settings
            .set_voice_live_voice("Kore".to_owned())
            .await
            .unwrap();
    }

    let Route::Gemini { key, target } = replies_route(&state, false).await.unwrap() else {
        panic!("expected the Gemini route");
    };

    assert_eq!(key.expose(), SECRET);
    assert_eq!(target.model, "gemini-9-tts");
    assert_eq!(target.voice.as_deref(), Some("Kore"));
}

#[tokio::test]
async fn the_default_model_and_voice_apply_when_none_is_chosen() {
    let state = make_state().await;
    put_key(&state);

    let Route::Gemini { target, .. } = replies_route(&state, false).await.unwrap() else {
        panic!("a stored key with no saved choice resolves to Gemini");
    };

    assert_eq!(target.model, DEFAULT_REPLIES_MODEL);
    assert_eq!(target.voice.as_deref(), Some("Orus"));
}

#[tokio::test]
async fn local_once_goes_local_even_with_gemini_chosen_and_a_key() {
    let state = make_state().await;
    put_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;

    assert!(matches!(
        replies_route(&state, true).await.unwrap(),
        Route::Local
    ));
    let handled = speak_if_gemini(&state, true, sentence("r", 0, "Hello.")).await;
    assert!(!handled, "localOnce leaves the sentence to the local path");
}

#[tokio::test]
async fn a_saved_local_choice_goes_local_without_reading_the_key_store() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    choose(&state, Some(VoiceProvider::Local)).await;

    assert!(matches!(
        replies_route(&state, false).await.unwrap(),
        Route::Local
    ));
}

#[tokio::test]
async fn with_no_key_and_no_choice_replies_stay_local_and_are_not_claimed() {
    let state = make_state().await;

    assert!(matches!(
        replies_route(&state, false).await.unwrap(),
        Route::Local
    ));
    assert!(!speak_if_gemini(&state, false, sentence("r", 0, "Hi.")).await);
}

#[tokio::test]
async fn an_unchosen_provider_survives_a_broken_credential_manager_but_a_gemini_choice_does_not() {
    let state = make_state_with(Arc::new(BrokenKeys)).await;
    assert!(matches!(
        replies_route(&state, false).await.unwrap(),
        Route::Local
    ));

    choose(&state, Some(VoiceProvider::Gemini)).await;
    let err = replies_route(&state, false).await.err().unwrap();
    assert_eq!(err, GeminiError::KeyStore);
}

#[tokio::test]
async fn a_gemini_choice_without_a_key_is_a_missing_key_error() {
    let state = make_state().await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    let err = replies_route(&state, false).await.err().unwrap();

    assert_eq!(err, GeminiError::MissingKey);
}

#[tokio::test]
async fn a_gemini_choice_without_a_key_is_reported_as_handled_not_spoken_locally() {
    let state = make_state().await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    assert!(speak_if_gemini(&state, false, sentence("r", 0, "Hi.")).await);
    assert!(
        !state.voice.cloud_speaker().stop_reply("r"),
        "the failed start stopped the reply"
    );
}

#[test]
fn a_reply_that_cannot_start_reports_once_across_all_its_sentences() {
    let speaker = CloudSpeaker::new();
    let (events, emit) = collector();

    for index in 0..3 {
        report_start_failure(
            &speaker,
            &sentence("r", index, "Hi."),
            GeminiError::MissingKey,
            &emit,
        );
    }

    let events = events.lock().unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["code"], "gemini_missing_key");
    assert_eq!(events[0]["replyId"], "r");
}

#[tokio::test]
async fn the_sentences_after_a_failed_start_are_never_synthesised() {
    let speaker = CloudSpeaker::new();
    let (synth, player) = (FakeSynth::default(), FakePlayer::default());
    let (_events, emit) = collector();
    report_start_failure(
        &speaker,
        &sentence("r", 0, "Hi."),
        GeminiError::MissingKey,
        &emit,
    );

    for index in 0..3 {
        run_sentence(
            &speaker,
            &synth,
            &player,
            &target(),
            &sentence("r", index, "Hi."),
            &emit,
        )
        .await;
    }

    assert!(synth.texts().is_empty());
    assert!(player.played.lock().unwrap().is_empty());
}

#[test]
fn local_once_is_false_when_absent_or_null_and_must_otherwise_be_a_boolean() {
    use serde_json::json;
    assert!(!local_once_arg(&[json!({ "replyId": "r" })]).unwrap());
    assert!(!local_once_arg(&[json!({ "localOnce": null })]).unwrap());
    assert!(local_once_arg(&[json!({ "localOnce": true })]).unwrap());
    assert!(!local_once_arg(&[json!({ "localOnce": false })]).unwrap());
    for bad in [json!("true"), json!(1), json!({})] {
        let err = local_once_arg(&[json!({ "localOnce": bad })]).unwrap_err();
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn a_spoken_sentence_is_played_and_emits_no_error() {
    let speaker = CloudSpeaker::new();
    let (synth, player) = (FakeSynth::default(), FakePlayer::default());
    let (events, emit) = collector();

    run_sentence(
        &speaker,
        &synth,
        &player,
        &target(),
        &sentence("r", 0, "Hello."),
        emit,
    )
    .await;

    assert_eq!(player.played.lock().unwrap().len(), 1);
    assert!(events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_failed_sentence_emits_the_error_payload_without_the_key() {
    use serde_json::json;
    let speaker = CloudSpeaker::new();
    let synth = FakeSynth::failing(GeminiError::InvalidKey);
    let player = FakePlayer::default();
    let (events, emit) = collector();

    run_sentence(
        &speaker,
        &synth,
        &player,
        &target(),
        &sentence("r1", 0, "Hello."),
        emit,
    )
    .await;

    let events = events.lock().unwrap();
    assert_eq!(
        *events,
        vec![json!({
            "mode": "replies",
            "code": "gemini_invalid_key",
            "message": format!("{} Model {DEFAULT_REPLIES_MODEL}.", GeminiError::InvalidKey),
            "replyId": "r1",
            "text": "Hello.",
            "model": DEFAULT_REPLIES_MODEL,
        })]
    );
    assert!(!events[0].to_string().contains(SECRET));
}

#[tokio::test]
async fn stopping_speech_stops_the_gemini_replies_in_flight() {
    let state = make_state().await;
    let speaker = state.voice.cloud_speaker();
    let (synth, player) = (FakeSynth::default(), FakePlayer::default());
    let (events, emit) = collector();
    run_sentence(
        speaker,
        &synth,
        &player,
        &target(),
        &sentence("r", 0, "One."),
        &emit,
    )
    .await;

    state.voice.stop_speaking().await;
    run_sentence(
        speaker,
        &synth,
        &player,
        &target(),
        &sentence("r", 1, "Two."),
        &emit,
    )
    .await;

    assert_eq!(
        synth.texts(),
        vec!["One."],
        "nothing is synthesised after the stop"
    );
    assert!(events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_audition_needs_a_key_and_a_personal_agent() {
    let state = make_state().await;
    let err = audition_inputs(&state).await.err().unwrap();
    assert_eq!(err.code, "gemini_missing_key");

    put_key(&state);
    let err = audition_inputs(&state).await.err().unwrap();
    assert_eq!(err.code, "not-personal-agent");

    crate::ipc::personal_agent::sessions_open_personal_agent(state.clone(), vec![])
        .await
        .unwrap();
    let (key, target, session_id) = audition_inputs(&state).await.unwrap();
    assert_eq!(key.expose(), SECRET);
    assert_eq!(target.model, DEFAULT_REPLIES_MODEL);
    assert!(!session_id.is_empty());
}

#[tokio::test]
async fn an_audition_speaks_the_sample_as_the_given_reply_and_reports_failure() {
    let speaker = CloudSpeaker::new();
    let id = CloudSpeaker::fresh_audition_id();
    let (synth, player) = (FakeSynth::default(), FakePlayer::default());
    let (events, emit) = collector();
    run_audition(&speaker, &synth, &player, &target(), "personal", &id, emit).await;
    assert_eq!(
        *player.played.lock().unwrap(),
        vec![(id.clone(), 0, AUDITION_SAMPLE.to_owned())]
    );
    assert!(events.lock().unwrap().is_empty());

    let failing = FakeSynth::failing(GeminiError::Offline);
    let (events, emit) = collector();
    let second = CloudSpeaker::fresh_audition_id();
    assert_ne!(id, second);
    run_audition(
        &speaker,
        &failing,
        &player,
        &target(),
        "personal",
        &second,
        emit,
    )
    .await;
    let events = events.lock().unwrap();
    assert_eq!(events[0]["replyId"], second.as_str());
    assert_eq!(events[0]["code"], "gemini_offline");
}

#[tokio::test]
async fn a_failure_that_spent_tokens_still_reports_only_its_error() {
    let spent = FailedCall {
        error: GeminiError::RateLimited {
            reason: "quota".to_owned(),
        },
        model: DEFAULT_REPLIES_MODEL.to_owned(),
        audio_seconds: 1.5,
        usage_metadata: Some(json!({ "promptTokenCount": 9 })),
        detail: Default::default(),
    };
    let (synth, player) = (FakeSynth::failing_call(spent), FakePlayer::default());
    let (events, emit) = collector();

    run_sentence(
        &CloudSpeaker::new(),
        &synth,
        &player,
        &target(),
        &sentence("r", 0, "Hi."),
        emit,
    )
    .await;

    let events = events.lock().unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["code"], "gemini_rate_limited");
    assert_eq!(events[0]["replyId"], "r");
    assert!(!events[0].to_string().contains("promptTokenCount"));
    assert!(player.played.lock().unwrap().is_empty());
}

async fn spoken_voice(state: &AppState) -> String {
    let synth = FakeSynth::default();
    let (_events, emit) = collector();
    run_sentence(
        &CloudSpeaker::new(),
        &synth,
        &FakePlayer::default(),
        &replies_target(state).await,
        &sentence("r", 0, "Hi."),
        emit,
    )
    .await;
    let started = synth.started.lock().unwrap();
    started[0].1.clone()
}

async fn saved_voice(state: &AppState) -> String {
    state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .live_voice
        .clone()
}

#[tokio::test]
async fn a_stored_voice_key_is_spoken_as_orus_and_the_saved_voice_is_untouched() {
    let raw = r#"{"voiceLiveVoice":"voicekey_x","voiceLiveFallbackVoice":"Orus"}"#;
    let state = make_state_in(crate::voice::test_support::memory_keys(), Some(raw)).await;
    assert_eq!(saved_voice(&state).await, "voicekey_x");

    assert_eq!(spoken_voice(&state).await, "Orus");

    assert_eq!(saved_voice(&state).await, "voicekey_x");
}

#[tokio::test]
async fn an_unsaved_custom_id_is_spoken_as_orus_and_a_saved_one_as_saved() {
    let raw = r#"{"voiceLiveVoice":"voice_gone","voiceLiveFallbackVoice":"Orus"}"#;
    let state = make_state_in(crate::voice::test_support::memory_keys(), Some(raw)).await;
    assert_eq!(spoken_voice(&state).await, "Orus");
    assert_eq!(saved_voice(&state).await, "voice_gone");

    {
        let mut settings = state.settings.lock().await;
        let mine = CustomVoice {
            id: "voice_mine".to_owned(),
            display_name: "Mine".to_owned(),
            status: CustomVoiceStatus::NotChecked,
        };
        settings.add_custom_voice(mine).await.unwrap();
        settings
            .set_voice_live_voice("voice_mine".to_owned())
            .await
            .unwrap();
    }
    assert_eq!(spoken_voice(&state).await, "voice_mine");
}

#[tokio::test]
async fn a_well_formed_name_is_spoken_as_saved_when_no_voice_list_is_held() {
    let state = make_state().await;
    state
        .settings
        .lock()
        .await
        .set_voice_live_voice("Charon".to_owned())
        .await
        .unwrap();

    assert_eq!(spoken_voice(&state).await, "Charon");
}

#[tokio::test]
async fn the_audition_sample_target_uses_the_one_main_voice() {
    let state = make_state().await;
    state
        .settings
        .lock()
        .await
        .set_voice_live_voice("Puck".to_owned())
        .await
        .unwrap();

    assert_eq!(replies_target(&state).await.voice.as_deref(), Some("Puck"));
}

#[test]
fn a_stored_voicekey_main_voice_speaks_orus_and_the_log_never_holds_it() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let cursor = crate::store::settings::log_capture::cursor();
    let spoken = runtime.block_on(async {
        let raw = r#"{"voiceLiveVoice":"voicekey_x","voiceLiveFallbackVoice":"Orus"}"#;
        let state = make_state_in(crate::voice::test_support::memory_keys(), Some(raw)).await;
        spoken_voice(&state).await
    });
    let lines = cursor.lines();

    assert_eq!(spoken, "Orus");
    assert!(
        lines.iter().any(|line| line.contains("not usable")),
        "{lines:?}"
    );
    assert!(
        lines.iter().all(|line| !line.contains("voicekey_x")),
        "{lines:?}"
    );
}

#[tokio::test]
async fn a_voice_missing_from_the_held_list_is_spoken_as_orus() {
    let state = make_state().await;
    state
        .settings
        .lock()
        .await
        .set_voice_live_voice("Charon".to_owned())
        .await
        .unwrap();
    state.voice.set_gemini_catalog_if(
        state.voice.catalog_generation(),
        vec!["Puck".to_owned(), "Orus".to_owned()],
    );

    assert_eq!(spoken_voice(&state).await, "Orus");
    assert_eq!(saved_voice(&state).await, "Charon");
}
