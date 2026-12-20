use std::collections::VecDeque;
use std::sync::atomic::AtomicUsize;
use std::sync::Mutex;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::{json, Value};

use super::*;
use crate::store::voice_turns::VoiceRole;
use crate::voice::gemini::live::audio::FakeAudio;
use crate::voice::gemini::live::clock::FakeClock;
use crate::voice::gemini::live::delegate::{fence, Behaviour, Delegate, FakeDelegate};
use crate::voice::gemini::live::transport::FakeTransport;
use crate::voice::gemini::live::turns::FakeVoiceTurnSink;
use crate::voice::gemini::live::usage::{EndReason, FakeUsageSink};
use crate::voice::gemini::GeminiError;

// Lives only in the transport factory, like the production key; no event may ever carry it.
const KEY: &str = "AIza-test-key-123";

#[derive(Default)]
struct Recorder(Mutex<Vec<LiveEvent>>);

impl LiveEvents for Recorder {
    fn emit(&self, event: LiveEvent) {
        self.0.lock().unwrap().push(event);
    }
}

impl Recorder {
    fn all(&self) -> Vec<LiveEvent> {
        self.0.lock().unwrap().clone()
    }

    fn phases(&self) -> Vec<LivePhase> {
        self.all()
            .into_iter()
            .filter_map(|event| match event {
                LiveEvent::State { phase, .. } => Some(phase),
                _ => None,
            })
            .collect()
    }

    fn error(&self) -> Option<(String, bool)> {
        self.all().into_iter().find_map(|event| match event {
            LiveEvent::Error {
                code,
                can_use_local,
                ..
            } => Some((code, can_use_local)),
            _ => None,
        })
    }

    fn notices(&self) -> Vec<LiveNoticeKind> {
        self.all()
            .into_iter()
            .filter_map(|event| match event {
                LiveEvent::Notice { kind, .. } => Some(kind),
                _ => None,
            })
            .collect()
    }
}

struct Rig {
    sockets: Vec<FakeTransport>,
    opened: Arc<AtomicUsize>,
    audio: FakeAudio,
    clock: FakeClock,
    events: Arc<Recorder>,
    turns: Arc<FakeVoiceTurnSink>,
    usage: Arc<FakeUsageSink>,
    delegate: Arc<FakeDelegate>,
    handle: LiveHandle,
}

fn params() -> LiveParams {
    LiveParams {
        session_id: "s1".to_owned(),
        model: "gemini-live-test".to_owned(),
        voice: "Puck".to_owned(),
        thinking_level: "minimal".to_owned(),
        persona: Some("You are Skippy.".to_owned()),
    }
}

fn factory(sockets: &[FakeTransport], opened: Arc<AtomicUsize>) -> TransportFactory {
    let queue: Arc<Mutex<VecDeque<FakeTransport>>> =
        Arc::new(Mutex::new(sockets.iter().cloned().collect()));
    Arc::new(move || {
        opened.fetch_add(1, Ordering::SeqCst);
        let next = queue.lock().unwrap().pop_front();
        let _key = KEY;
        Box::pin(async move {
            match next {
                Some(socket) => Ok(Box::new(socket) as Box<dyn LiveTransport>),
                None => Err(LiveFailure::Gemini(GeminiError::Offline)),
            }
        })
    })
}

fn rig_with(
    sockets: Vec<FakeTransport>,
    transport: Option<TransportFactory>,
    with_usage: bool,
) -> Rig {
    rig_build(
        sockets,
        transport,
        with_usage,
        Behaviour::Reply("On it.".to_owned()),
        None,
    )
}

/// `custom` replaces the delegate the session talks to; `rig.delegate` then records nothing.
fn rig_build(
    sockets: Vec<FakeTransport>,
    transport: Option<TransportFactory>,
    with_usage: bool,
    behaviour: Behaviour,
    custom: Option<Arc<dyn Delegate>>,
) -> Rig {
    let opened = Arc::new(AtomicUsize::new(0));
    let audio = FakeAudio::new();
    let clock = FakeClock::new();
    let events = Arc::new(Recorder::default());
    let turns = Arc::new(FakeVoiceTurnSink::default());
    let usage = Arc::new(FakeUsageSink::default());
    let delegate = Arc::new(FakeDelegate::new(behaviour));
    let transport = transport.unwrap_or_else(|| factory(&sockets, opened.clone()));
    let handle = start_live(
        params(),
        LiveDeps {
            transport,
            audio: Arc::new(audio.clone()),
            clock: Arc::new(clock.clone()),
            delegate: custom.unwrap_or_else(|| delegate.clone()),
            turns: turns.clone(),
            usage: with_usage.then(|| usage.clone() as Arc<dyn UsageSink>),
            events: events.clone(),
        },
    );
    Rig {
        sockets,
        opened,
        audio,
        clock,
        events,
        turns,
        usage,
        delegate,
        handle,
    }
}

fn rig(sockets: usize) -> Rig {
    // `vec![x; n]` would clone one shared-state fake n times, so build each socket separately.
    let sockets = (0..sockets.max(1))
        .map(|_| FakeTransport::holding_key(KEY))
        .collect();
    rig_with(sockets, None, false)
}

async fn settle() {
    for _ in 0..80 {
        tokio::task::yield_now().await;
    }
}

async fn run_for(rig: &Rig, total: Duration) {
    let step = Duration::from_millis(100);
    let mut elapsed = Duration::ZERO;
    while elapsed < total {
        rig.clock.advance(step);
        elapsed += step;
        settle().await;
    }
}

fn push(socket: &FakeTransport, frame: Value) {
    socket.push_text(&frame.to_string());
}

async fn ready(rig: &Rig) {
    push(&rig.sockets[0], json!({ "setupComplete": {} }));
    settle().await;
}

fn frames(socket: &FakeTransport) -> Vec<Value> {
    socket
        .sent()
        .iter()
        .map(|text| serde_json::from_str(text).unwrap())
        .collect()
}

fn audio_frames(socket: &FakeTransport) -> Vec<Value> {
    frames(socket)
        .into_iter()
        .filter(|frame| frame.get("realtimeInput").is_some())
        .collect()
}

fn model_audio(bytes: usize, extra: Value) -> Value {
    let mut content = json!({
        "modelTurn": { "parts": [{ "inlineData": {
            "mimeType": "audio/pcm;rate=24000",
            "data": BASE64.encode(vec![1u8; bytes]),
        } }] }
    });
    content
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    json!({ "serverContent": content })
}

fn ended_count(rig: &Rig) -> usize {
    rig.events
        .phases()
        .iter()
        .filter(|phase| **phase == LivePhase::Ended)
        .count()
}

#[tokio::test]
async fn start_emits_starting_before_anything_else_and_sends_setup_first() {
    let rig = rig(1);
    assert_eq!(
        rig.events.all()[0],
        LiveEvent::State {
            session_id: "s1".to_owned(),
            phase: LivePhase::Starting,
            provider: LiveProvider::Gemini,
        }
    );
    settle().await;
    let sent = frames(&rig.sockets[0]);
    assert_eq!(sent.len(), 1);
    let setup = &sent[0]["setup"];
    assert_eq!(setup["model"], "models/gemini-live-test");
    assert!(sent[0].to_string().contains("You are Skippy."));
    assert!(sent[0].to_string().contains("Puck"));
}

#[tokio::test]
async fn nothing_but_setup_is_sent_until_setup_complete_arrives() {
    let rig = rig(1);
    rig.audio.push_capture(vec![7; 1280]);
    settle().await;
    assert_eq!(rig.sockets[0].sent().len(), 1);
    assert!(!rig.audio.is_capturing());
    assert_eq!(rig.events.phases(), vec![LivePhase::Starting]);

    ready(&rig).await;
    assert_eq!(
        rig.events.phases(),
        vec![LivePhase::Starting, LivePhase::Listening]
    );
}

#[tokio::test]
async fn capture_frames_stream_as_realtime_input_once_listening() {
    let rig = rig(1);
    rig.audio.push_capture(vec![7; 1280]);
    ready(&rig).await;
    let audio = audio_frames(&rig.sockets[0]);
    assert_eq!(audio.len(), 1);
    let blob = &audio[0]["realtimeInput"]["audio"];
    assert_eq!(blob["mimeType"], "audio/pcm;rate=16000");
    assert_eq!(
        BASE64.decode(blob["data"].as_str().unwrap()).unwrap(),
        vec![7; 1280]
    );
}

#[tokio::test]
async fn model_audio_plays_and_a_turn_complete_returns_to_listening() {
    let rig = rig(1);
    ready(&rig).await;
    push(
        &rig.sockets[0],
        model_audio(4800, json!({ "turnComplete": true })),
    );
    settle().await;
    let played: usize = rig.audio.played().iter().map(Vec::len).sum();
    assert_eq!(played, 4800);
    assert_eq!(
        rig.events.phases(),
        vec![
            LivePhase::Starting,
            LivePhase::Listening,
            LivePhase::Speaking,
            LivePhase::Listening
        ]
    );
}

#[tokio::test]
async fn an_interruption_flushes_playback() {
    let rig = rig(1);
    ready(&rig).await;
    push(&rig.sockets[0], model_audio(4800, json!({})));
    push(
        &rig.sockets[0],
        json!({ "serverContent": { "interrupted": true } }),
    );
    settle().await;
    assert_eq!(rig.audio.flushes(), 1);
    assert_eq!(rig.events.phases().last(), Some(&LivePhase::Listening));
}

#[tokio::test]
async fn transcription_becomes_stored_turns_announced_to_the_renderer() {
    let rig = rig(1);
    ready(&rig).await;
    push(
        &rig.sockets[0],
        json!({ "serverContent": {
            "inputTranscription": { "text": "hello there" },
            "outputTranscription": { "text": "hi, how can I help" },
            "turnComplete": true,
        } }),
    );
    settle().await;
    let stored = rig.turns.turns.lock().unwrap().clone();
    assert_eq!(stored.len(), 2);
    assert!(stored
        .iter()
        .any(|t| t.role == VoiceRole::User && t.text == "hello there"));
    assert!(stored
        .iter()
        .any(|t| t.role == VoiceRole::Model && t.text == "hi, how can I help"));
    let announced = rig
        .events
        .all()
        .into_iter()
        .filter(|event| matches!(event, LiveEvent::TurnAdded { .. }))
        .count();
    assert_eq!(announced, 2);
}

#[tokio::test]
async fn a_tool_call_round_trips_through_the_delegate_under_the_same_id() {
    let rig = rig(1);
    ready(&rig).await;
    push(
        &rig.sockets[0],
        json!({ "toolCall": { "functionCalls": [{
            "id": "call-9",
            "name": "ask_personal_agent",
            "args": { "request": "open the build" },
        }] } }),
    );
    settle().await;
    assert_eq!(
        *rig.delegate.requests.lock().unwrap(),
        vec!["open the build"]
    );
    let events = rig.events.all();
    assert!(events.contains(&LiveEvent::DelegateSent {
        session_id: "s1".to_owned(),
        message_id: "item-1".to_owned(),
    }));
    assert!(!events.iter().any(|event| matches!(
        event,
        LiveEvent::DelegateSent { message_id, .. } if message_id == "call-9"
    )));
    let responses: Vec<Value> = frames(&rig.sockets[0])
        .into_iter()
        .filter(|frame| frame.get("toolResponse").is_some())
        .collect();
    assert_eq!(responses.len(), 1);
    let answer = &responses[0]["toolResponse"]["functionResponses"][0];
    assert_eq!(answer["id"], "call-9");
    assert_eq!(answer["response"]["output"], fence("On it."));
}

#[tokio::test]
async fn silence_frames_keep_the_socket_alive_while_the_user_is_quiet() {
    let rig = rig(1);
    ready(&rig).await;
    assert!(audio_frames(&rig.sockets[0]).is_empty());
    rig.clock.advance(Duration::from_secs(5));
    settle().await;
    let audio = audio_frames(&rig.sockets[0]);
    assert_eq!(audio.len(), 1);
    let data = audio[0]["realtimeInput"]["audio"]["data"].as_str().unwrap();
    assert_eq!(BASE64.decode(data).unwrap(), vec![0u8; 3200]);
}

#[tokio::test]
async fn go_away_reconnects_with_the_stored_resume_handle_and_keeps_going() {
    let rig = rig(2);
    push(&rig.sockets[1], json!({ "setupComplete": {} }));
    ready(&rig).await;
    push(
        &rig.sockets[0],
        json!({ "sessionResumptionUpdate": { "newHandle": "h-1", "resumable": true } }),
    );
    push(&rig.sockets[0], json!({ "goAway": { "timeLeft": "2s" } }));
    settle().await;
    run_for(&rig, Duration::from_secs(10)).await;

    assert_eq!(rig.opened.load(Ordering::SeqCst), 2);
    assert!(rig.sockets[0].closed_by_client());
    let reopened = rig.sockets[1].sent();
    assert!(reopened[0].contains("\"setup\"") && reopened[0].contains("h-1"));
    assert!(rig.handle.is_active());
    assert_eq!(ended_count(&rig), 0);
    assert!(rig.events.error().is_none());
}

#[tokio::test]
async fn usage_metadata_is_reported_once_when_the_session_ends() {
    let rig = rig_with(vec![FakeTransport::new()], None, true);
    ready(&rig).await;
    push(
        &rig.sockets[0],
        json!({ "usageMetadata": {
            "promptTokenCount": 10, "responseTokenCount": 5, "totalTokenCount": 15,
        } }),
    );
    settle().await;
    rig.handle.stop().await;
    rig.handle.stop().await;
    let records = rig.usage.records.lock().unwrap().clone();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].total_tokens, 15);
    assert_eq!(records[0].end_reason, EndReason::User);
}

#[tokio::test]
async fn the_sink_hears_the_start_and_each_usage_frame_then_the_abandon_hook_runs_once() {
    let rig = rig_with(vec![FakeTransport::new()], None, true);
    ready(&rig).await;
    let frame = json!({ "usageMetadata": { "totalTokenCount": 7, "promptTokensDetails": [
        { "modality": "AUDIO", "tokenCount": 5 }] } });
    push(&rig.sockets[0], frame.clone());
    push(&rig.sockets[0], frame);
    settle().await;
    rig.handle.stop().await;
    settle().await;
    assert_eq!(*rig.usage.started.lock().unwrap(), ["gemini-live-test"]);
    let progress = rig.usage.progress.lock().unwrap().clone();
    assert_eq!(progress.len(), 2);
    assert_eq!(progress[1].counts.input_audio, 5);
    assert_eq!(rig.usage.abandoned.load(Ordering::SeqCst), 1);
    assert_eq!(rig.usage.records.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_panicking_session_still_frees_the_slot_and_tells_the_sink_it_was_abandoned() {
    let rig = rig_with(vec![FakeTransport::new()], None, true);
    ready(&rig).await;
    rig.usage.panic_on_progress.store(true, Ordering::SeqCst);
    rig.sockets[0].push_text(r#"{"usageMetadata":{"totalTokenCount":1}}"#);
    settle().await;
    assert!(!rig.handle.is_active());
    assert_eq!(rig.usage.abandoned.load(Ordering::SeqCst), 1);
    assert!(rig.usage.records.lock().unwrap().is_empty());
}

#[tokio::test]
async fn stop_releases_the_microphone_and_socket_and_is_idempotent() {
    let rig = rig(1);
    ready(&rig).await;
    tokio::join!(rig.handle.stop(), rig.handle.stop());
    rig.handle.stop().await;
    assert_eq!(rig.audio.stops(), 1);
    assert!(!rig.audio.is_capturing());
    assert!(rig.sockets[0].closed_by_client());
    assert!(!rig.handle.is_active());
    assert_eq!(ended_count(&rig), 1);
    assert_eq!(rig.events.phases().last(), Some(&LivePhase::Ended));
    assert!(rig.events.error().is_none());
}

#[tokio::test]
async fn stopping_while_the_server_has_not_confirmed_setup_still_ends_cleanly() {
    let rig = rig(1);
    settle().await;
    rig.handle.stop().await;
    assert!(rig.sockets[0].closed_by_client());
    assert_eq!(rig.audio.stops(), 1);
    assert_eq!(ended_count(&rig), 1);
    assert!(rig.events.error().is_none());
}

#[tokio::test]
async fn dropping_the_handle_releases_the_microphone() {
    let rig = rig(1);
    ready(&rig).await;
    drop(rig.handle);
    settle().await;
    assert_eq!(rig.audio.stops(), 1);
    assert!(rig.sockets[0].closed_by_client());
}

#[tokio::test]
async fn each_close_class_ends_with_its_code_a_released_mic_and_one_ended() {
    let cases: [(u16, String, &str); 4] = [
        (
            1008,
            format!("Invalid credentials {KEY}"),
            "gemini_invalid_key",
        ),
        (1007, "bad payload".to_owned(), "gemini_voice_rejected"),
        (
            1011,
            "RESOURCE_EXHAUSTED quota".to_owned(),
            "gemini_rate_limited",
        ),
        (1003, "unsupported".to_owned(), "gemini_error"),
    ];
    for (code, reason, expected) in cases {
        let rig = rig(1);
        ready(&rig).await;
        rig.sockets[0].push_close(code, &reason);
        settle().await;
        assert_eq!(
            rig.events.error(),
            Some((expected.to_owned(), false)),
            "close {code}"
        );
        assert_eq!(rig.audio.stops(), 1, "close {code}");
        assert!(!rig.audio.is_capturing());
        assert_eq!(ended_count(&rig), 1, "close {code}");
        assert_eq!(rig.events.phases().last(), Some(&LivePhase::Ended));
        assert!(
            !format!("{:?}", rig.events.all()).contains(KEY),
            "close {code}"
        );
    }
}

#[tokio::test]
async fn a_factory_failure_ends_with_its_code_and_the_session_never_listens() {
    let failing: TransportFactory =
        Arc::new(|| Box::pin(async { Err(LiveFailure::Gemini(GeminiError::InvalidKey)) }));
    let rig = rig_with(vec![FakeTransport::new()], Some(failing), false);
    settle().await;
    assert_eq!(
        rig.events.error(),
        Some(("gemini_invalid_key".to_owned(), false))
    );
    assert!(!rig.events.phases().contains(&LivePhase::Listening));
    assert_eq!(rig.audio.stops(), 1);
    assert_eq!(ended_count(&rig), 1);
}

#[tokio::test]
async fn a_socket_that_cannot_take_the_setup_frame_ends_offline() {
    let socket = FakeTransport::new();
    socket.fail_sends();
    let rig = rig_with(vec![socket], None, false);
    settle().await;
    assert_eq!(
        rig.events.error(),
        Some(("gemini_offline".to_owned(), false))
    );
    assert_eq!(ended_count(&rig), 1);
}

#[tokio::test]
async fn an_idle_timeout_close_is_a_notice_not_an_error() {
    let rig = rig(1);
    ready(&rig).await;
    rig.sockets[0].push_close(1008, "session idle timeout");
    settle().await;
    assert_eq!(rig.events.notices(), vec![LiveNoticeKind::IdleTimeout]);
    assert!(rig.events.error().is_none());
    assert_eq!(ended_count(&rig), 1);
    assert_eq!(rig.audio.stops(), 1);
}

#[tokio::test]
async fn a_drop_with_no_resume_handle_ends_with_the_limit_notice() {
    let rig = rig(1);
    ready(&rig).await;
    rig.sockets[0].push_drop();
    settle().await;
    assert_eq!(rig.events.notices(), vec![LiveNoticeKind::Limit]);
    assert!(rig.events.error().is_none());
    assert_eq!(ended_count(&rig), 1);
    assert_eq!(rig.audio.stops(), 1);
}

#[path = "session_calls.test.rs"]
mod calls;
#[path = "session_finish.test.rs"]
mod finish;
#[path = "session_playback.test.rs"]
mod playback;
#[path = "session_resume.test.rs"]
mod resume;
