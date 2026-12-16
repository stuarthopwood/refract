use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::store::voice_turns::{VoiceRole, VoiceTurn};
use crate::voice::gemini::live::audio::FakeAudio;
use crate::voice::gemini::live::clock::FakeClock;
use crate::voice::gemini::live::delegate::{Behaviour, FakeDelegate};
use crate::voice::gemini::live::transport::FakeTransport;
use crate::voice::gemini::live::turns::FakeVoiceTurnSink;
use crate::voice::gemini::ApiKey;
use crate::voice::test_support::{put_model, settle, Fakes};
use serde_json::json;
use tokio::sync::Mutex as AsyncMutex;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

async fn make_state(fakes: &Fakes) -> AppState {
    let dir = crate::test_scratch::path(format!("refract-voice-live-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    let registry = RegistryStore::open(&dir).await.expect("open registry");
    let settings = SettingsStore::open(&dir).await.expect("open settings");
    let registry = Arc::new(AsyncMutex::new(registry));
    let settings = Arc::new(AsyncMutex::new(settings));
    let app_handle_slot: Arc<StdMutex<Option<tauri::AppHandle>>> = Arc::new(StdMutex::new(None));
    let events = EventSink::new(app_handle_slot.clone(), registry.clone());
    let session_manager = SessionManager::new(registry.clone(), settings.clone(), events);
    AppState {
        voice: fakes.service(dir.clone()),
        key_store: crate::voice::test_support::memory_keys(),
        data_dir: dir,
        registry,
        settings,
        app_handle: app_handle_slot,
        session_manager,
    }
}

async fn personal_id(state: &AppState) -> String {
    let session = super::super::personal_agent::sessions_open_personal_agent(state.clone(), vec![])
        .await
        .expect("personal agent");
    session["id"].as_str().expect("id").to_owned()
}

async fn choose(state: &AppState, provider: Option<VoiceProvider>) {
    state
        .settings
        .lock()
        .await
        .set_voice_provider(VoiceMode::Live, provider)
        .await
        .expect("save provider");
}

fn store_key(state: &AppState) {
    state
        .key_store
        .set(&ApiKey::new(SECRET).expect("key"))
        .expect("store key");
}

fn args(session_id: &str, local_once: bool) -> Vec<Value> {
    vec![json!({ "sessionId": session_id, "localOnce": local_once })]
}

async fn refusal(state: &AppState, registry: &LiveRegistry, args: Vec<Value>) -> IpcError {
    match check_start(state, registry, &args).await {
        Ok(_) => panic!("the start was accepted"),
        Err(err) => err,
    }
}

fn quiet_events() -> Arc<RendererEvents> {
    Arc::new(RendererEvents::new(Arc::new(|_, _| {})))
}

/// A conversation that stays open: its socket never answers.
fn open_conversation() -> LiveHandle {
    let transport: TransportFactory = Arc::new(|| {
        Box::pin(async { Ok(Box::new(FakeTransport::new()) as Box<dyn LiveTransport>) })
    });
    start_live(
        LiveParams {
            session_id: "s1".to_owned(),
            model: "gemini-live-test".to_owned(),
            voice: "Puck".to_owned(),
            thinking_level: "minimal".to_owned(),
            persona: None,
        },
        LiveDeps {
            transport,
            audio: Arc::new(FakeAudio::new()),
            clock: Arc::new(FakeClock::new()),
            delegate: Arc::new(FakeDelegate::new(Behaviour::Reply("ok".to_owned()))),
            turns: Arc::new(FakeVoiceTurnSink::default()),
            usage: None,
            events: quiet_events(),
        },
    )
}

#[tokio::test]
async fn a_missing_session_id_is_an_invalid_argument() {
    let state = make_state(&Fakes::default()).await;

    for bad in [
        vec![],
        vec![json!({})],
        vec![json!({ "sessionId": "" })],
        vec![json!({ "sessionId": "s", "localOnce": "yes" })],
    ] {
        let err = refusal(&state, &LiveRegistry::default(), bad).await;
        assert_eq!(err.code, "invalid-argument");
    }
}

#[tokio::test]
async fn only_the_personal_agent_may_start_and_that_check_comes_first() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    put_model(&state.data_dir);
    let registry = LiveRegistry::default();
    registry
        .insert_if_idle("other", open_conversation)
        .expect("held");

    let err = refusal(&state, &registry, args("not-a-session", false)).await;

    assert_eq!(err.code, "not-personal-agent");
}

#[tokio::test]
async fn a_running_recording_refuses_before_a_running_conversation() {
    let fakes = Fakes::default();
    let state = make_state(&fakes).await;
    put_model(&state.data_dir);
    state
        .settings
        .lock()
        .await
        .set_voice_input_enabled(true)
        .await
        .expect("enable voice");
    super::super::voice::start_recording(state.clone(), vec![json!({ "sessionId": "personal" })])
        .await
        .expect("recording");
    settle().await;
    let id = personal_id(&state).await;
    let registry = LiveRegistry::default();
    registry
        .insert_if_idle("other", open_conversation)
        .expect("held");

    let err = refusal(&state, &registry, args(&id, false)).await;

    assert_eq!(err.code, "recording-active");
}

#[tokio::test]
async fn a_running_conversation_refuses_before_the_provider_checks() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    choose(&state, Some(VoiceProvider::Local)).await;
    let registry = LiveRegistry::default();
    registry
        .insert_if_idle("other", open_conversation)
        .expect("held");

    let err = refusal(&state, &registry, args(&id, false)).await;

    assert_eq!(err.code, "live-active");
}

#[tokio::test]
async fn a_second_start_cannot_replace_a_running_conversation() {
    let registry = LiveRegistry::default();
    registry
        .insert_if_idle("a", open_conversation)
        .expect("first");

    let err = registry
        .insert_if_idle("b", open_conversation)
        .expect_err("second refused");

    assert_eq!(err.code, "live-active");
    stop_sessions(&registry, None).await;
}

#[tokio::test]
async fn the_local_provider_and_local_once_return_local_unavailable_without_a_key_read() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    store_key(&state);

    choose(&state, Some(VoiceProvider::Local)).await;
    let local = refusal(&state, &LiveRegistry::default(), args(&id, false)).await;
    choose(&state, Some(VoiceProvider::Gemini)).await;
    let once = refusal(&state, &LiveRegistry::default(), args(&id, true)).await;

    for err in [local, once] {
        assert_eq!(err.code, "live_local_unavailable");
        assert_eq!(err.message, "Local Live isn't available yet.");
    }
}

#[tokio::test]
async fn gemini_without_a_key_is_refused_as_missing_key() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    let err = refusal(&state, &LiveRegistry::default(), args(&id, false)).await;

    assert_eq!(err.code, "gemini_missing_key");
}

#[tokio::test]
async fn gemini_with_a_key_plans_a_start_from_the_saved_settings() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    store_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    {
        let mut settings = state.settings.lock().await;
        settings
            .set_voice_live_voice("Puck".to_owned())
            .await
            .expect("voice");
        settings
            .set_voice_persona("You are Skippy.".to_owned())
            .await
            .expect("persona");
    }

    let plan = check_start(&state, &LiveRegistry::default(), &args(&id, false))
        .await
        .map_err(|err| err.code)
        .expect("accepted");

    assert_eq!(plan.params.session_id, id);
    assert_eq!(plan.params.voice, "Puck");
    assert_eq!(plan.params.model, LIVE_FLAGSHIP);
    assert_eq!(plan.params.thinking_level, "minimal");
    assert_eq!(plan.params.persona.as_deref(), Some("You are Skippy."));
}

#[tokio::test]
async fn stopping_an_idle_session_is_a_successful_no_op() {
    let state = make_state(&Fakes::default()).await;

    let by_id = live_stop(state.clone(), vec![json!({ "sessionId": "nothing" })]).await;
    let all = live_stop(state.clone(), vec![]).await;
    let bad = live_stop(state, vec![json!({ "sessionId": 3 })]).await;

    assert_eq!(by_id.expect("no-op"), Value::Null);
    assert_eq!(all.expect("no-op"), Value::Null);
    assert_eq!(bad.expect_err("rejected").code, "invalid-argument");
}

#[tokio::test]
async fn stopping_ends_a_running_conversation_and_frees_the_slot() {
    let registry = LiveRegistry::default();
    registry
        .insert_if_idle("s1", open_conversation)
        .expect("started");
    assert!(registry.any_active());

    stop_sessions(&registry, Some("s1")).await;

    assert!(!registry.any_active());
    registry
        .insert_if_idle("s1", open_conversation)
        .expect("a new start is accepted");
    stop_sessions(&registry, None).await;
}

fn turn() -> VoiceTurn {
    VoiceTurn {
        id: "t1".to_owned(),
        live_session_id: "live-1".to_owned(),
        role: VoiceRole::Model,
        text: "Hello there".to_owned(),
        at: 1_700_000_000_000,
    }
}

#[test]
fn every_event_has_the_contract_name_and_camel_case_fields() {
    let cases = [
        (
            LiveEvent::State {
                session_id: "s1".into(),
                phase: LivePhase::Starting,
                provider: LiveProvider::Gemini,
            },
            VOICE_LIVE_STATE,
            json!({ "sessionId": "s1", "state": "connecting", "provider": "gemini" }),
        ),
        (
            LiveEvent::Error {
                session_id: "s1".into(),
                code: "gemini_invalid_key".into(),
                message: "The key was refused.".into(),
                can_use_local: false,
            },
            VOICE_LIVE_ERROR,
            json!({
                "sessionId": "s1",
                "code": "gemini_invalid_key",
                "message": "The key was refused.",
                "canUseLocal": false
            }),
        ),
        (
            LiveEvent::Notice {
                session_id: "s1".into(),
                kind: LiveNoticeKind::Limit,
                message: "Limit reached.".into(),
            },
            VOICE_LIVE_NOTICE,
            json!({ "sessionId": "s1", "kind": "limit", "message": "Limit reached." }),
        ),
        (
            LiveEvent::TurnAdded {
                session_id: "s1".into(),
                turn: turn(),
            },
            VOICE_TURN_ADDED,
            json!({
                "sessionId": "s1",
                "turn": {
                    "id": "t1",
                    "liveSessionId": "live-1",
                    "role": "model",
                    "text": "Hello there",
                    "at": 1_700_000_000_000_i64
                }
            }),
        ),
        (
            LiveEvent::DelegateSent {
                session_id: "s1".into(),
                message_id: "call-9".into(),
            },
            VOICE_DELEGATE_SENT,
            json!({ "sessionId": "s1", "messageId": "call-9" }),
        ),
    ];

    for (event, name, expected) in cases {
        assert_eq!(event_payload(&event, "user"), (name, expected));
    }
}

#[test]
fn the_ended_state_carries_why_the_conversation_ended() {
    let sent: Arc<StdMutex<Vec<(&'static str, Value)>>> = Arc::default();
    let sink = Arc::clone(&sent);
    let events = RendererEvents::new(Arc::new(move |name, payload| {
        sink.lock().unwrap().push((name, payload));
    }));
    let ended = || LiveEvent::State {
        session_id: "s1".into(),
        phase: LivePhase::Ended,
        provider: LiveProvider::Gemini,
    };

    events.emit(ended());
    events.emit(LiveEvent::Notice {
        session_id: "s1".into(),
        kind: LiveNoticeKind::IdleTimeout,
        message: "Quiet for too long.".into(),
    });
    events.emit(ended());
    events.emit(LiveEvent::Error {
        session_id: "s1".into(),
        code: "gemini_offline".into(),
        message: "Offline.".into(),
        can_use_local: false,
    });
    events.emit(ended());

    let reasons: Vec<Value> = sent
        .lock()
        .unwrap()
        .iter()
        .filter(|(name, _)| *name == VOICE_LIVE_STATE)
        .map(|(_, payload)| payload["reason"].clone())
        .collect();
    assert_eq!(
        reasons,
        [json!("user"), json!("idle-timeout"), json!("error")]
    );
}

#[tokio::test]
async fn no_refusal_or_event_ever_carries_the_key() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    store_key(&state);
    let mut shown = Vec::new();
    choose(&state, Some(VoiceProvider::Local)).await;
    shown.push(refusal(&state, &LiveRegistry::default(), args(&id, false)).await);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    shown.push(refusal(&state, &LiveRegistry::default(), args(&id, true)).await);
    shown.push(refusal(&state, &LiveRegistry::default(), args("unknown", false)).await);
    let refusals: Vec<String> = shown
        .iter()
        .map(|err| format!("{} {}", err.code, err.message))
        .collect();

    let (_, error_event) = event_payload(
        &LiveEvent::Error {
            session_id: id,
            code: "gemini_invalid_key".into(),
            message: "The key was refused.".into(),
            can_use_local: false,
        },
        "error",
    );

    for text in refusals
        .iter()
        .chain(std::iter::once(&error_event.to_string()))
    {
        assert!(!text.contains(SECRET), "key leaked in {text}");
    }
}
