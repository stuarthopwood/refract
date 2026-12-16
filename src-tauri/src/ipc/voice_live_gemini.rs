// IPC for a Gemini Live conversation: `voice.liveStart` and `voice.liveStop`, and the `voice:live*`
// events the session emits. One conversation at a time; this module owns its handle. The API key
// is read only inside the transport factory and never reaches an event, an error or a log.
use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};

use serde_json::{json, Value};

use crate::events::{
    VOICE_DELEGATE_SENT, VOICE_LIVE_ERROR, VOICE_LIVE_NOTICE, VOICE_LIVE_STATE, VOICE_TURN_ADDED,
};
use crate::store::session_kind::SessionKind;
use crate::store::voice_turns::VoiceTurnStore;
use crate::voice::gemini::live::audio::LiveAudioError;
use crate::voice::gemini::live::clock::SystemClock;
use crate::voice::gemini::live::errors::{upgrade_failure, LiveFailure};
use crate::voice::gemini::live::pa_delegate::{PersonalAgentDelegate, SessionPaSend};
use crate::voice::gemini::live::session::{
    start_live, LiveDeps, LiveEvent, LiveEvents, LiveHandle, LiveNoticeKind, LiveParams, LivePhase,
    LiveProvider, TransportFactory,
};
use crate::voice::gemini::live::sidecar_audio::{live_route, SidecarAudio};
use crate::voice::gemini::live::transport::LiveTransport;
use crate::voice::gemini::live::ws::{WsTransport, LIVE_URL};
use crate::voice::gemini::models::LIVE_FLAGSHIP;
use crate::voice::gemini::resolve::resolve_provider;
use crate::voice::gemini::{ThinkingLevel, VoiceMode, VoiceProvider};

use super::voice_gemini::{gemini_error, stored_key};
use super::{invalid_argument, AppState, Dispatcher, HandlerFuture, IpcError};

/// Sends a renderer event; the app injects the real emitter, tests a recorder.
pub(super) type EmitFn = Arc<dyn Fn(&'static str, Value) + Send + Sync>;

pub fn register(d: &mut Dispatcher) {
    d.register("voice.liveStart", live_start);
    d.register("voice.liveStop", live_stop);
}

/// The running conversation, keyed by Personal Agent session id.
#[derive(Default)]
pub(super) struct LiveRegistry {
    handles: StdMutex<HashMap<String, Arc<LiveHandle>>>,
}

impl LiveRegistry {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<LiveHandle>>> {
        self.handles.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// True while any conversation runs. Finished ones are dropped here, which also stops them.
    pub(super) fn any_active(&self) -> bool {
        let mut handles = self.lock();
        handles.retain(|_, handle| handle.is_active());
        !handles.is_empty()
    }

    /// Starts `start` and keeps its handle, unless a conversation is already running.
    fn insert_if_idle(
        &self,
        session_id: &str,
        start: impl FnOnce() -> LiveHandle,
    ) -> Result<(), IpcError> {
        let mut handles = self.lock();
        handles.retain(|_, handle| handle.is_active());
        if !handles.is_empty() {
            return Err(live_active());
        }
        handles.insert(session_id.to_owned(), Arc::new(start()));
        Ok(())
    }

    /// Takes the handle for `session_id`, or every handle when none is named.
    fn take(&self, session_id: Option<&str>) -> Vec<Arc<LiveHandle>> {
        let mut handles = self.lock();
        match session_id {
            Some(id) => handles.remove(id).into_iter().collect(),
            None => handles.drain().map(|(_, handle)| handle).collect(),
        }
    }
}

fn registry() -> &'static LiveRegistry {
    static REGISTRY: std::sync::LazyLock<LiveRegistry> =
        std::sync::LazyLock::new(LiveRegistry::default);
    &REGISTRY
}

fn live_active() -> IpcError {
    IpcError::new("live-active", "A Live conversation is already running.")
}

fn local_unavailable() -> IpcError {
    let failure = LiveFailure::LocalUnavailable;
    IpcError::new(failure.code(), failure.message())
}

/// What a start needs once every refusal has passed.
pub(super) struct StartPlan {
    pub(super) params: LiveParams,
}

/// Runs the refusals in spec 150's order and then resolves the provider. Reads no key text.
pub(super) async fn check_start(
    state: &AppState,
    registry: &LiveRegistry,
    args: &[Value],
) -> Result<StartPlan, IpcError> {
    let session_id = args
        .first()
        .and_then(|payload| payload.get("sessionId"))
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| invalid_argument("voice.liveStart expects { sessionId: non-empty string }"))?
        .to_owned();
    let local_once = match args.first().and_then(|payload| payload.get("localOnce")) {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(_) => {
            return Err(invalid_argument(
                "voice.liveStart: localOnce must be a boolean",
            ))
        }
    };

    let kind = state
        .registry
        .lock()
        .await
        .get_session(&session_id)
        .map(|session| session.kind);
    if kind != Some(SessionKind::Personal) {
        return Err(IpcError::new(
            "not-personal-agent",
            "Live conversation is only available in the Personal Agent.",
        ));
    }
    if state.voice.status().recording.is_some() {
        return Err(IpcError::new(
            "recording-active",
            "Finish the recording before starting a Live conversation.",
        ));
    }
    if registry.any_active() {
        return Err(live_active());
    }

    let gemini = state.settings.lock().await.get().voice.gemini.clone();
    let saved = gemini.provider(VoiceMode::Live);
    // A local choice never needs the key store, so a broken Credential Manager cannot block it.
    let key_set = if local_once || saved == Some(VoiceProvider::Local) {
        false
    } else {
        stored_key(&state.key_store)
            .await
            .map_err(gemini_error)?
            .is_some()
    };
    match resolve_provider(saved, key_set, local_once).map_err(gemini_error)? {
        VoiceProvider::Local => return Err(local_unavailable()),
        VoiceProvider::Gemini => {}
    }

    let persona = gemini.persona.trim();
    Ok(StartPlan {
        params: LiveParams {
            session_id,
            model: gemini
                .live_model
                .clone()
                .unwrap_or_else(|| LIVE_FLAGSHIP.to_owned()),
            voice: gemini.live_voice.clone(),
            thinking_level: thinking_wire(gemini.live_thinking_level).to_owned(),
            persona: (!persona.is_empty()).then(|| persona.to_owned()),
        },
    })
}

fn thinking_wire(level: ThinkingLevel) -> &'static str {
    match level {
        ThinkingLevel::Minimal => "minimal",
        ThinkingLevel::Low => "low",
        ThinkingLevel::Medium => "medium",
        ThinkingLevel::High => "high",
    }
}

/// Opens the Live socket with the stored key. The key lives only inside this future.
fn transport_factory(state: &AppState) -> TransportFactory {
    let store = Arc::clone(&state.key_store);
    Arc::new(move || {
        let store = Arc::clone(&store);
        Box::pin(async move {
            let key = stored_key(&store)
                .await
                .map_err(LiveFailure::Gemini)?
                .ok_or_else(LiveFailure::missing_key)?;
            match WsTransport::connect(LIVE_URL, key.expose()).await {
                Ok(socket) => Ok(Box::new(socket) as Box<dyn LiveTransport>),
                Err(err) => Err(upgrade_failure(err.failure(), key.expose())),
            }
        })
    })
}

fn app_emitter(state: &AppState) -> EmitFn {
    let app_handle = Arc::clone(&state.app_handle);
    Arc::new(move |name, payload| {
        let app = app_handle
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        if let Some(app) = app {
            crate::events::emit(&app, name, payload);
        }
    })
}

/// Why the speech sidecar could not serve as the Live audio device, in words the renderer can show.
fn audio_unavailable(error: LiveAudioError) -> IpcError {
    let message = match error {
        LiveAudioError::SidecarTooOld { .. } => {
            "The speech engine is out of date. Restart Refract to update it.".to_owned()
        }
        LiveAudioError::Unresponsive => "The speech engine did not respond.".to_owned(),
        LiveAudioError::Unreachable(reason) => {
            format!("The speech engine could not be reached: {reason}")
        }
    };
    IpcError::new("live_audio_unavailable", message)
}

/// Wires every production collaborator for one conversation; starts the speech sidecar if needed.
async fn build_deps(state: &AppState, session_id: &str) -> Result<LiveDeps, IpcError> {
    let port = state
        .voice
        .live_port()
        .map_err(|err| IpcError::new(err.code(), err.to_string()))?;
    let audio = SidecarAudio::connect(port, Arc::clone(live_route()))
        .await
        .map_err(audio_unavailable)?;
    Ok(LiveDeps {
        transport: transport_factory(state),
        audio: Arc::new(audio),
        clock: Arc::new(SystemClock::new()),
        delegate: Arc::new(PersonalAgentDelegate::new(Arc::new(SessionPaSend::new(
            Arc::clone(&state.session_manager),
            session_id.to_owned(),
        )))),
        turns: Arc::new(VoiceTurnStore::new(&state.data_dir)),
        usage: None,
        events: Arc::new(RendererEvents::new(app_emitter(state))),
    })
}

pub fn live_start(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let plan = check_start(&state, registry(), &args).await?;
        let session_id = plan.params.session_id.clone();
        let deps = build_deps(&state, &session_id).await?;
        registry().insert_if_idle(&session_id, || start_live(plan.params, deps))?;
        Ok(Value::Null)
    })
}

pub fn live_stop(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let session_id = match args.first().and_then(|payload| payload.get("sessionId")) {
            None | Some(Value::Null) => None,
            Some(Value::String(id)) if !id.is_empty() => Some(id.clone()),
            Some(_) => {
                return Err(invalid_argument(
                    "voice.liveStop expects { sessionId?: non-empty string }",
                ))
            }
        };
        stop_sessions(registry(), session_id.as_deref()).await;
        Ok(Value::Null)
    })
}

/// Idle sessions are a no-op, so a double stop is harmless.
pub(super) async fn stop_sessions(registry: &LiveRegistry, session_id: Option<&str>) {
    for handle in registry.take(session_id) {
        handle.stop().await;
    }
}

/// Turns session events into the `voice:live*` renderer events.
pub(super) struct RendererEvents {
    send: EmitFn,
    // The state event ends with a reason, but the session reports why only through the preceding
    // notice or error event.
    end_reason: StdMutex<&'static str>,
}

impl RendererEvents {
    pub(super) fn new(send: EmitFn) -> Self {
        Self {
            send,
            end_reason: StdMutex::new("user"),
        }
    }

    fn set_reason(&self, reason: &'static str) {
        *self
            .end_reason
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = reason;
    }

    fn reason(&self) -> &'static str {
        *self
            .end_reason
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl LiveEvents for RendererEvents {
    fn emit(&self, event: LiveEvent) {
        match &event {
            LiveEvent::Notice { kind, .. } => self.set_reason(notice_kind(*kind)),
            LiveEvent::Error { .. } => self.set_reason("error"),
            _ => {}
        }
        let (name, payload) = event_payload(&event, self.reason());
        (self.send)(name, payload);
    }
}

fn notice_kind(kind: LiveNoticeKind) -> &'static str {
    match kind {
        LiveNoticeKind::IdleTimeout => "idle-timeout",
        LiveNoticeKind::Limit => "limit",
    }
}

fn phase_wire(phase: LivePhase) -> &'static str {
    match phase {
        LivePhase::Starting => "connecting",
        LivePhase::Listening | LivePhase::Speaking => "listening",
        LivePhase::Thinking => "thinking-tool",
        LivePhase::Ended => "ended",
    }
}

/// The renderer event name and camelCase payload for one session event. `reason` rides on `ended`.
pub(super) fn event_payload(event: &LiveEvent, reason: &str) -> (&'static str, Value) {
    match event {
        LiveEvent::State {
            session_id,
            phase,
            provider,
        } => {
            let provider = match provider {
                LiveProvider::Gemini => "gemini",
            };
            let mut payload = json!({
                "sessionId": session_id,
                "state": phase_wire(*phase),
                "provider": provider,
            });
            if *phase == LivePhase::Ended {
                payload["reason"] = json!(reason);
            }
            (VOICE_LIVE_STATE, payload)
        }
        LiveEvent::Error {
            session_id,
            code,
            message,
            can_use_local,
        } => (
            VOICE_LIVE_ERROR,
            json!({
                "sessionId": session_id,
                "code": code,
                "message": message,
                "canUseLocal": can_use_local,
            }),
        ),
        LiveEvent::Notice {
            session_id,
            kind,
            message,
        } => (
            VOICE_LIVE_NOTICE,
            json!({
                "sessionId": session_id,
                "kind": notice_kind(*kind),
                "message": message,
            }),
        ),
        LiveEvent::TurnAdded { session_id, turn } => (
            VOICE_TURN_ADDED,
            json!({
                "sessionId": session_id,
                "turn": serde_json::to_value(turn).expect("a voice turn is always JSON"),
            }),
        ),
        LiveEvent::DelegateSent {
            session_id,
            message_id,
        } => (
            VOICE_DELEGATE_SENT,
            json!({ "sessionId": session_id, "messageId": message_id }),
        ),
    }
}

#[cfg(test)]
#[path = "voice_live_gemini.test.rs"]
mod tests;
