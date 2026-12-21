use super::*;
use crate::events::EventSink;
use crate::session::SessionManager;
use crate::store::registry::RegistryStore;
use crate::store::settings::SettingsStore;
use crate::store::voice_turns::{VoiceRole, VoiceTurn};
use crate::voice::gemini::live::audio::FakeAudio;
use crate::voice::gemini::live::clock::BoxFuture;
use crate::voice::gemini::live::clock::FakeClock;
use crate::voice::gemini::live::delegate::{Behaviour, FakeDelegate};
use crate::voice::gemini::live::transport::FakeTransport;
use crate::voice::gemini::live::turns::FakeVoiceTurnSink;
use crate::voice::gemini::ApiKey;
use crate::voice::test_support::{put_model, settle, Fakes};
use serde_json::json;
use std::sync::atomic::AtomicUsize;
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

fn fake_deps(transport: TransportFactory) -> LiveDeps {
    LiveDeps {
        transport,
        audio: Arc::new(FakeAudio::new()),
        clock: Arc::new(FakeClock::new()),
        delegate: Arc::new(FakeDelegate::new(Behaviour::Reply("ok".to_owned()))),
        turns: Arc::new(FakeVoiceTurnSink::default()),
        usage: None,
        events: quiet_events(),
    }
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
        fake_deps(transport),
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
        .reserve("other")
        .expect("held")
        .start(open_conversation);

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
        .reserve("other")
        .expect("held")
        .start(open_conversation);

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
        .reserve("other")
        .expect("held")
        .start(open_conversation);

    let err = refusal(&state, &registry, args(&id, false)).await;

    assert_eq!(err.code, "live-active");
}

#[tokio::test]
async fn a_second_start_cannot_replace_a_running_conversation() {
    let registry = LiveRegistry::default();
    registry
        .reserve("a")
        .expect("first")
        .start(open_conversation);

    let err = registry.reserve("b").err().expect("second refused");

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
async fn a_custom_main_voice_sends_the_fallback_voice_to_live() {
    use crate::store::settings::voice::{CustomVoice, CustomVoiceStatus};
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    store_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    {
        let mut settings = state.settings.lock().await;
        let custom = CustomVoice {
            id: "voice_mine".to_owned(),
            display_name: "Mine".to_owned(),
            status: CustomVoiceStatus::NotChecked,
        };
        settings.add_custom_voice(custom).await.expect("custom");
        settings
            .set_voice_live_voice("voice_mine".to_owned())
            .await
            .expect("voice");
        settings
            .set_voice_live_fallback_voice("Orus".to_owned())
            .await
            .expect("fallback");
    }

    let plan = check_start(&state, &LiveRegistry::default(), &args(&id, false))
        .await
        .map_err(|err| err.code)
        .expect("accepted");

    assert_eq!(plan.params.voice, "Orus");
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
        .reserve("s1")
        .expect("started")
        .start(open_conversation);
    assert!(registry.any_active());

    stop_sessions(&registry, Some("s1")).await;

    assert!(!registry.any_active());
    registry
        .reserve("s1")
        .expect("a new start is accepted")
        .start(open_conversation);
    stop_sessions(&registry, None).await;
}

fn counting_transport(constructed: &Arc<AtomicUsize>) -> TransportFactory {
    let constructed = Arc::clone(constructed);
    Arc::new(move || {
        constructed.fetch_add(1, Ordering::SeqCst);
        Box::pin(async { Ok(Box::new(FakeTransport::new()) as Box<dyn LiveTransport>) })
    })
}

async fn ready_state() -> (AppState, String) {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    store_key(&state);
    choose(&state, Some(VoiceProvider::Gemini)).await;
    (state, id)
}

#[tokio::test]
async fn a_refused_start_builds_no_collaborators_and_constructs_no_transport() {
    let (state, id) = ready_state().await;
    let registry = LiveRegistry::default();
    registry
        .reserve("other")
        .expect("held")
        .start(open_conversation);
    let built = Arc::new(AtomicUsize::new(0));
    let constructed = Arc::new(AtomicUsize::new(0));

    let err = start_conversation(&state, &registry, &args(&id, false), |_| {
        built.fetch_add(1, Ordering::SeqCst);
        async { Ok(fake_deps(counting_transport(&constructed))) }
    })
    .await
    .expect_err("refused");
    settle().await;

    assert_eq!(err.code, "live-active");
    assert_eq!(built.load(Ordering::SeqCst), 0);
    assert_eq!(constructed.load(Ordering::SeqCst), 0);
    stop_sessions(&registry, None).await;
}

/// Runs a start that must be refused and returns its error code, the collaborators built, and the
/// transports constructed.
async fn refused_start_counts(state: &AppState, args: Vec<Value>) -> (&'static str, usize, usize) {
    let registry = LiveRegistry::default();
    let built = Arc::new(AtomicUsize::new(0));
    let constructed = Arc::new(AtomicUsize::new(0));

    let err = start_conversation(state, &registry, &args, |_| {
        built.fetch_add(1, Ordering::SeqCst);
        async { Ok(fake_deps(counting_transport(&constructed))) }
    })
    .await
    .expect_err("refused");
    settle().await;

    assert!(!registry.any_active());
    (
        err.code,
        built.load(Ordering::SeqCst),
        constructed.load(Ordering::SeqCst),
    )
}

#[tokio::test]
async fn a_start_with_no_key_builds_nothing_and_opens_no_transport() {
    let state = make_state(&Fakes::default()).await;
    let id = personal_id(&state).await;
    choose(&state, Some(VoiceProvider::Gemini)).await;

    let counts = refused_start_counts(&state, args(&id, false)).await;

    assert_eq!(counts, ("gemini_missing_key", 0, 0));
}

#[tokio::test]
async fn a_local_start_builds_nothing_and_opens_no_transport() {
    let (state, id) = ready_state().await;
    let once = refused_start_counts(&state, args(&id, true)).await;
    choose(&state, Some(VoiceProvider::Local)).await;
    let provider = refused_start_counts(&state, args(&id, false)).await;

    assert_eq!(once, ("live_local_unavailable", 0, 0));
    assert_eq!(provider, ("live_local_unavailable", 0, 0));
}

#[tokio::test]
async fn a_second_claim_is_refused_while_the_first_start_is_still_building() {
    let registry = LiveRegistry::default();
    let first = registry.reserve("a").expect("first claim");

    let err = registry.reserve("b").err().expect("second refused");

    assert_eq!(err.code, "live-active");
    assert!(registry.any_active());
    drop(first);
}

#[tokio::test]
async fn a_failed_build_frees_the_slot_for_the_next_start() {
    let (state, id) = ready_state().await;
    let registry = LiveRegistry::default();

    let err = start_conversation(&state, &registry, &args(&id, false), |_| async {
        Err::<LiveDeps, IpcError>(IpcError::new("live_audio_unavailable", "no sidecar"))
    })
    .await
    .expect_err("build failed");

    assert_eq!(err.code, "live_audio_unavailable");
    assert!(!registry.any_active());
    registry.reserve(&id).expect("the slot is free again");
}

#[tokio::test]
async fn a_stop_that_lands_while_building_wins() {
    let registry = LiveRegistry::default();
    let reservation = registry.reserve("s1").expect("claim");

    stop_sessions(&registry, Some("s1")).await;
    reservation.start(|| unreachable!("a cancelled start must not run"));

    assert!(!registry.any_active());
}

#[tokio::test]
async fn an_accepted_start_holds_the_slot_until_stopped() {
    let (state, id) = ready_state().await;
    let registry = LiveRegistry::default();
    let constructed = Arc::new(AtomicUsize::new(0));

    start_conversation(&state, &registry, &args(&id, false), |_| async {
        Ok(fake_deps(counting_transport(&constructed)))
    })
    .await
    .expect("accepted");

    assert!(registry.any_active());
    stop_sessions(&registry, None).await;
    assert!(!registry.any_active());
}

#[tokio::test]
async fn a_panicked_run_frees_the_slot_for_the_next_start() {
    let (state, id) = ready_state().await;
    let registry = LiveRegistry::default();
    let panicking: TransportFactory = Arc::new(
        || -> BoxFuture<'static, Result<Box<dyn LiveTransport>, LiveFailure>> {
            panic!("transport factory bug")
        },
    );
    start_conversation(&state, &registry, &args(&id, false), |_| async {
        Ok(fake_deps(panicking))
    })
    .await
    .expect("the first start is accepted");
    settle().await;
    assert!(!registry.any_active());
    let constructed = Arc::new(AtomicUsize::new(0));

    start_conversation(&state, &registry, &args(&id, false), |_| async {
        Ok(fake_deps(counting_transport(&constructed)))
    })
    .await
    .expect("a panicked run must not leave the slot held");
    settle().await;

    assert_eq!(constructed.load(Ordering::SeqCst), 1);
    stop_sessions(&registry, None).await;
}

#[tokio::test]
async fn local_once_does_not_change_the_saved_provider() {
    let (state, id) = ready_state().await;

    let err = refusal(&state, &LiveRegistry::default(), args(&id, true)).await;

    assert_eq!(err.code, "live_local_unavailable");
    let saved = state
        .settings
        .lock()
        .await
        .get()
        .voice
        .gemini
        .provider(VoiceMode::Live);
    assert!(saved == Some(VoiceProvider::Gemini));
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
                model: None,
                status: None,
                reason: None,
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
fn an_error_event_carries_model_status_and_reason_only_when_known() {
    let error = |model: Option<&str>, status: Option<u16>, reason: Option<&str>| LiveEvent::Error {
        session_id: "s1".into(),
        code: "gemini_error".into(),
        message: "Gemini returned an error.".into(),
        can_use_local: false,
        model: model.map(str::to_owned),
        status,
        reason: reason.map(str::to_owned),
    };

    let (_, full) = event_payload(
        &error(Some("gemini-live-x"), Some(1008), Some("Policy violation")),
        "error",
    );
    let (_, status_only) = event_payload(&error(None, Some(503), None), "error");

    assert_eq!(full["model"], json!("gemini-live-x"));
    assert_eq!(full["status"], json!(1008));
    assert_eq!(full["reason"], json!("Policy violation"));
    assert!(status_only.get("model").is_none());
    assert!(status_only.get("reason").is_none());
    assert_eq!(status_only["status"], json!(503));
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
        model: None,
        status: None,
        reason: None,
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
            model: None,
            status: None,
            reason: None,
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

#[path = "voice_live_gemini_build.test.rs"]
mod build;
