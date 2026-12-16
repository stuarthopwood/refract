// The Live conversation loop: opens the socket through the factory, sends the setup frame, streams
// microphone audio once the server confirms it, and routes everything the server sends back.
use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use tokio::task::{JoinError, JoinSet};

use super::super::{GeminiError, ThinkingLevel};
use super::audio::{InputChunker, LiveAudio, OutputBuffer};
use super::clock::Clock;
use super::delegate::{ToolRunner, ASK_PERSONAL_AGENT};
use super::errors::{classify_close, CloseOutcome, LiveEnd, LiveFailure};
use super::keepalive::{Keepalive, Traffic};
use super::resume::{GapBuffer, Resumption, Step, Trigger};
use super::session::{
    LiveDeps, LiveEvent, LiveNoticeKind, LiveParams, LivePhase, LiveProvider, Stop,
};
use super::setup::{build_setup, scheduling_for, SetupParams};
use super::transport::{CloseInfo, Incoming, LiveTransport};
use super::turns::TurnBuffer;
use super::usage::{report, EndReason, UsageTracker};
use super::wire::{
    Blob, FunctionResponse, RealtimeInput, RealtimeInputMessage, ServerContent, ServerMessage,
    ToolCall, ToolResponse, ToolResponseMessage, INPUT_AUDIO_MIME,
};
use crate::store::voice_turns::VoiceRole;

/// Stopping must release the microphone and the socket within this long.
const CLOSE_BUDGET: Duration = Duration::from_secs(1);
/// Longest wait for `setupComplete` on one socket.
const SETUP_TIMEOUT: Duration = Duration::from_secs(15);
/// Lead time assumed for a `goAway` whose `timeLeft` could not be read.
const DEFAULT_GO_AWAY: Duration = Duration::from_secs(30);

enum End {
    User,
    Idle,
    Limit,
    Failed(LiveFailure),
}

enum Flow {
    Continue,
    Reconnect(Trigger),
    End(End),
}

enum Open {
    Stopped,
    Failed(LiveFailure),
}

fn offline() -> LiveFailure {
    LiveFailure::Gemini(GeminiError::Offline)
}

/// The microphone side: capture state plus the audio kept while the socket is down.
struct Mic {
    audio: Arc<dyn LiveAudio>,
    chunker: InputChunker,
    gap: GapBuffer,
    open: bool,
}

/// Drives `work` to completion while still draining the microphone into the gap buffer, so a slow
/// connect loses no speech. `None` means a stop was requested first.
async fn pump<T>(mic: &mut Mic, stop: &Stop, work: impl Future<Output = T>) -> Option<T> {
    tokio::pin!(work);
    loop {
        tokio::select! {
            biased;
            () = stop.requested() => return None,
            out = &mut work => return Some(out),
            chunk = mic.audio.next_chunk(), if mic.open => match chunk {
                Some(bytes) => mic.gap.push(bytes),
                None => mic.open = false,
            },
        }
    }
}

async fn close_bounded(clock: &dyn Clock, transport: &mut dyn LiveTransport) {
    tokio::select! {
        () = transport.close() => {}
        () = clock.sleep(CLOSE_BUDGET) => {}
    }
}

fn close_parts(info: Option<CloseInfo>) -> (Option<u16>, String) {
    match info {
        Some(info) => (Some(info.code), info.reason),
        None => (None, String::new()),
    }
}

/// Waits for `setupComplete`; anything else the server says first is not ours to act on.
async fn await_setup(
    transport: &mut dyn LiveTransport,
    clock: &dyn Clock,
    voice: &str,
) -> Result<(), LiveFailure> {
    let timeout = clock.sleep(SETUP_TIMEOUT);
    tokio::pin!(timeout);
    loop {
        let incoming = tokio::select! {
            biased;
            incoming = transport.recv() => incoming,
            () = &mut timeout => return Err(offline()),
        };
        match incoming {
            Incoming::Text(text) => {
                if ServerMessage::parse(&text).is_ok_and(|m| m.setup_complete.is_some()) {
                    return Ok(());
                }
            }
            Incoming::Closed(info) => {
                let (code, reason) = close_parts(info);
                // The key never reaches the session; only the factory knows it.
                return Err(match classify_close(code, &reason, true, voice, "") {
                    CloseOutcome::Fail(failure) => failure,
                    _ => offline(),
                });
            }
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

fn parse_thinking(level: &str) -> ThinkingLevel {
    serde_json::from_value(Value::String(level.to_owned())).unwrap_or_default()
}

pub(super) struct Session {
    params: LiveParams,
    thinking: ThinkingLevel,
    deps: LiveDeps,
    stop: Arc<Stop>,
    transport: Option<Box<dyn LiveTransport>>,
    mic: Mic,
    resume: Resumption,
    keepalive: Keepalive,
    out: OutputBuffer,
    buffer: TurnBuffer,
    tracker: UsageTracker,
    runner: ToolRunner,
    calls: JoinSet<FunctionResponse>,
    phase: LivePhase,
    /// Set once the server sends anything but `setupComplete`; a 1007 before that means a bad voice.
    seen_content: bool,
}

impl Session {
    pub(super) fn new(params: LiveParams, deps: LiveDeps, stop: Arc<Stop>) -> Self {
        let thinking = parse_thinking(&params.thinking_level);
        Self {
            thinking,
            stop,
            transport: None,
            mic: Mic {
                audio: deps.audio.clone(),
                chunker: InputChunker::new(),
                gap: GapBuffer::new(),
                open: false,
            },
            resume: Resumption::new(),
            keepalive: Keepalive::new(deps.clock.clone()),
            out: OutputBuffer::new(),
            buffer: TurnBuffer::new(params.session_id.clone()),
            tracker: UsageTracker::new(params.session_id.clone(), params.model.clone(), now_ms()),
            runner: ToolRunner::new(
                deps.delegate.clone(),
                deps.clock.clone(),
                scheduling_for(thinking).is_some(),
            ),
            calls: JoinSet::new(),
            phase: LivePhase::Starting,
            seen_content: false,
            params,
            deps,
        }
    }

    pub(super) async fn run(mut self) {
        let end = self.drive().await;
        self.finish(end).await;
    }

    fn emit(&self, event: LiveEvent) {
        self.deps.events.emit(event);
    }

    fn set_phase(&mut self, phase: LivePhase) {
        if self.phase != phase {
            self.phase = phase;
            self.emit(LiveEvent::State {
                session_id: self.params.session_id.clone(),
                phase,
                provider: LiveProvider::Gemini,
            });
        }
    }

    async fn drive(&mut self) -> End {
        match self.open(None).await {
            Ok(transport) => self.transport = Some(transport),
            Err(Open::Stopped) => return End::User,
            Err(Open::Failed(failure)) => return End::Failed(failure),
        }
        self.keepalive = Keepalive::new(self.deps.clock.clone());
        // The mic opens only after the server accepted the setup, so no audio precedes it.
        if self.mic.audio.start_capture().await.is_err() {
            return End::Failed(LiveFailure::Gemini(GeminiError::ClientSetup));
        }
        self.mic.open = true;
        self.set_phase(LivePhase::Listening);
        loop {
            let Some(transport) = self.transport.as_mut() else {
                return End::Failed(offline());
            };
            let flow = tokio::select! {
                biased;
                () = self.stop.requested() => Flow::End(End::User),
                incoming = transport.recv() => self.on_incoming(incoming).await,
                joined = self.calls.join_next(), if !self.calls.is_empty() => {
                    self.on_tool_done(joined).await
                }
                chunk = self.mic.audio.next_chunk(), if self.mic.open => self.on_capture(chunk).await,
                () = self.deps.clock.sleep(self.keepalive.time_until_due()) => self.on_keepalive().await,
            };
            match flow {
                Flow::Continue => {}
                Flow::End(end) => return end,
                Flow::Reconnect(trigger) => {
                    if let Err(end) = self.reconnect(trigger).await {
                        return end;
                    }
                }
            }
        }
    }

    /// Opens a socket, sends the setup frame (with the resume handle on a reconnect) and waits for
    /// the server to accept it.
    async fn open(&mut self, handle: Option<&str>) -> Result<Box<dyn LiveTransport>, Open> {
        let factory = self.deps.transport.clone();
        let mut transport = match pump(&mut self.mic, &self.stop, factory()).await {
            None => return Err(Open::Stopped),
            Some(Err(failure)) => return Err(Open::Failed(failure)),
            Some(Ok(transport)) => transport,
        };
        let setup = build_setup(&SetupParams {
            model: &self.params.model,
            voice: &self.params.voice,
            thinking: self.thinking,
            persona: self.params.persona.as_deref().unwrap_or(""),
            resume_handle: handle,
        });
        let sent = match serde_json::to_string(&setup) {
            Ok(text) => transport.send_text(text).await.is_ok(),
            Err(_) => false,
        };
        let clock = self.deps.clock.clone();
        if !sent {
            close_bounded(&*clock, transport.as_mut()).await;
            return Err(Open::Failed(offline()));
        }
        let voice = self.params.voice.clone();
        let setup_wait = await_setup(transport.as_mut(), &*clock, &voice);
        match pump(&mut self.mic, &self.stop, setup_wait).await {
            Some(Ok(())) => Ok(transport),
            Some(Err(failure)) => {
                close_bounded(&*clock, transport.as_mut()).await;
                Err(Open::Failed(failure))
            }
            None => {
                close_bounded(&*clock, transport.as_mut()).await;
                Err(Open::Stopped)
            }
        }
    }

    /// One resume cycle: back off as planned, close the old socket first (two sockets on one handle
    /// make Gemini close both), then reopen with the stored handle. Every give-up is a `limit`.
    async fn reconnect(&mut self, trigger: Trigger) -> Result<(), End> {
        let clock = self.deps.clock.clone();
        let mut step = self.resume.begin(clock.now(), trigger);
        let mut old_closed = false;
        loop {
            let after = match step {
                Step::End(_) => return Err(End::Limit),
                Step::Connect { after } => after,
            };
            if !after.is_zero()
                && pump(&mut self.mic, &self.stop, clock.sleep(after))
                    .await
                    .is_none()
            {
                return Err(End::User);
            }
            if !old_closed {
                if let Some(mut old) = self.transport.take() {
                    close_bounded(&*clock, old.as_mut()).await;
                }
                self.tracker.connection_closed();
                self.resume.old_socket_closed();
                old_closed = true;
            }
            let Ok(handle) = self.resume.start_attempt(clock.now()) else {
                return Err(End::Limit);
            };
            match self.open(Some(handle.as_str())).await {
                Ok(transport) => {
                    self.transport = Some(transport);
                    self.resume.connected();
                    self.seen_content = false;
                    self.keepalive = Keepalive::new(clock.clone());
                    // A send failure here shows up as a close on the next `recv`, which restarts the cycle.
                    for chunk in self.mic.gap.drain() {
                        self.send_audio(&chunk).await;
                    }
                    return Ok(());
                }
                Err(Open::Stopped) => return Err(End::User),
                Err(Open::Failed(failure)) if failure == offline() => {
                    step = self.resume.attempt_failed(clock.now());
                }
                Err(Open::Failed(failure)) => return Err(End::Failed(failure)),
            }
        }
    }

    async fn send_json<T: Serialize>(&mut self, message: &T) -> bool {
        let Ok(text) = serde_json::to_string(message) else {
            // Only wire structs of strings are sent, so this is a bug, not a socket fault.
            log::error!("a Live frame could not be encoded");
            return true;
        };
        let Some(transport) = self.transport.as_mut() else {
            return false;
        };
        let sent = transport.send_text(text).await.is_ok();
        if sent {
            self.keepalive.record(Traffic::ClientMessage);
        }
        sent
    }

    async fn send_audio(&mut self, pcm: &[u8]) -> bool {
        let message = RealtimeInputMessage {
            realtime_input: RealtimeInput {
                audio: Blob {
                    data: BASE64.encode(pcm),
                    mime_type: INPUT_AUDIO_MIME.to_owned(),
                },
            },
        };
        self.send_json(&message).await
    }

    async fn on_capture(&mut self, chunk: Option<Vec<u8>>) -> Flow {
        let Some(bytes) = chunk else {
            self.mic.open = false;
            return Flow::Continue;
        };
        for frame in self.mic.chunker.push(&bytes) {
            self.tracker.add_input_audio(frame.len());
            if !self.send_audio(&frame).await {
                return Flow::Reconnect(Trigger::Dropped);
            }
        }
        Flow::Continue
    }

    async fn on_keepalive(&mut self) -> Flow {
        match self.keepalive.due() {
            Some(silence) if !self.send_audio(&silence).await => Flow::Reconnect(Trigger::Dropped),
            _ => Flow::Continue,
        }
    }

    async fn on_tool_done(&mut self, joined: Option<Result<FunctionResponse, JoinError>>) -> Flow {
        let Some(Ok(response)) = joined else {
            return Flow::Continue;
        };
        let message = ToolResponseMessage {
            tool_response: ToolResponse {
                function_responses: vec![response],
            },
        };
        if self.send_json(&message).await {
            Flow::Continue
        } else {
            Flow::Reconnect(Trigger::Dropped)
        }
    }

    async fn on_incoming(&mut self, incoming: Incoming) -> Flow {
        let info = match incoming {
            Incoming::Text(text) => return self.on_text(&text).await,
            Incoming::Closed(info) => info,
        };
        let (code, reason) = close_parts(info);
        match classify_close(code, &reason, !self.seen_content, &self.params.voice, "") {
            CloseOutcome::Normal | CloseOutcome::End(LiveEnd::User) => Flow::End(End::User),
            CloseOutcome::End(LiveEnd::IdleTimeout) => Flow::End(End::Idle),
            CloseOutcome::End(LiveEnd::Limit) => Flow::End(End::Limit),
            CloseOutcome::End(LiveEnd::Error) => Flow::End(End::Failed(offline())),
            CloseOutcome::Fail(failure) => Flow::End(End::Failed(failure)),
            CloseOutcome::Reconnect => Flow::Reconnect(Trigger::Dropped),
        }
    }

    async fn on_text(&mut self, text: &str) -> Flow {
        let Ok(message) = ServerMessage::parse(text) else {
            return Flow::Continue;
        };
        if message.setup_complete.is_none() {
            self.seen_content = true;
        }
        if let Some(update) = &message.session_resumption_update {
            self.resume.handle_update(
                self.deps.clock.now(),
                update.new_handle.as_deref(),
                update.resumable,
            );
        }
        if let Some(usage) = &message.usage_metadata {
            self.tracker.apply(usage);
        }
        if let Some(cancel) = &message.tool_call_cancellation {
            self.runner.cancel(&cancel.ids);
        }
        if let Some(content) = message.server_content {
            self.on_content(content).await;
        }
        if let Some(call) = message.tool_call {
            self.on_tool_call(call).await;
        }
        match message.go_away {
            Some(go_away) => Flow::Reconnect(Trigger::GoAway {
                time_left: go_away.time_left().unwrap_or(DEFAULT_GO_AWAY),
            }),
            None => Flow::Continue,
        }
    }

    async fn on_content(&mut self, content: ServerContent) {
        if content.interrupted {
            self.out.clear();
            self.mic.audio.flush_playback().await;
            self.set_phase(LivePhase::Listening);
        }
        let at = now_ms();
        if let Some(heard) = &content.input_transcription {
            self.buffer.push(VoiceRole::User, &heard.text, at);
        }
        if let Some(said) = &content.output_transcription {
            self.buffer.push(VoiceRole::Model, &said.text, at);
        }
        if let Some(model_turn) = content.model_turn {
            for blob in model_turn
                .parts
                .into_iter()
                .filter_map(|part| part.inline_data)
            {
                let Ok(pcm) = BASE64.decode(&blob.data) else {
                    continue;
                };
                self.tracker.add_output_audio(pcm.len());
                self.set_phase(LivePhase::Speaking);
                if let Some(block) = self.out.push(&pcm) {
                    self.play(block).await;
                }
            }
        }
        if content.turn_complete {
            if let Some(rest) = self.out.finish() {
                self.play(rest).await;
            }
            self.set_phase(LivePhase::Listening);
        }
        if content.turn_complete || content.interrupted {
            self.flush_turns().await;
        }
    }

    async fn on_tool_call(&mut self, call: ToolCall) {
        // The user's turn that triggered the call is stored before the request leaves.
        self.flush_turns().await;
        self.set_phase(LivePhase::Thinking);
        for function_call in call.function_calls {
            if function_call.name == ASK_PERSONAL_AGENT {
                self.emit(LiveEvent::DelegateSent {
                    session_id: self.params.session_id.clone(),
                    message_id: function_call.id.clone(),
                });
            }
            let work = self.runner.start(function_call);
            self.calls.spawn(work);
        }
    }

    async fn play(&self, block: Vec<u8>) {
        if self.mic.audio.play(block).await.is_err() {
            log::warn!("voice playback failed");
        }
    }

    async fn flush_turns(&mut self) {
        let flushed = self.buffer.flush(&*self.deps.turns).await;
        for turn in flushed.written {
            self.emit(LiveEvent::TurnAdded {
                session_id: self.params.session_id.clone(),
                turn,
            });
        }
    }

    /// Releases the microphone and socket together inside the budget, then reports once.
    async fn finish(mut self, end: End) {
        self.mic.open = false;
        let transport = self.transport.take();
        let audio = self.mic.audio.clone();
        let clock = self.deps.clock.clone();
        tokio::select! {
            () = async {
                tokio::join!(audio.stop(), async {
                    if let Some(mut transport) = transport {
                        transport.close().await;
                    }
                });
            } => {}
            () = clock.sleep(CLOSE_BUDGET) => {}
        }
        self.calls.abort_all();
        self.flush_turns().await;

        let session_id = self.params.session_id.clone();
        let reason = match &end {
            End::User => EndReason::User,
            End::Idle => EndReason::IdleTimeout,
            End::Limit => EndReason::Limit,
            End::Failed(_) => EndReason::Error,
        };
        match end {
            End::User => {}
            End::Idle => self.emit(LiveEvent::Notice {
                session_id: session_id.clone(),
                kind: LiveNoticeKind::IdleTimeout,
                message: "The conversation ended after a long silence.".to_owned(),
            }),
            End::Limit => self.emit(LiveEvent::Notice {
                session_id: session_id.clone(),
                kind: LiveNoticeKind::Limit,
                message: "The Gemini Live session reached its limit.".to_owned(),
            }),
            End::Failed(failure) => self.emit(LiveEvent::Error {
                session_id: session_id.clone(),
                code: failure.code().to_owned(),
                message: failure.message(),
                can_use_local: false,
            }),
        }
        if let Some(sink) = &self.deps.usage {
            report(&**sink, self.tracker.finish(now_ms(), reason));
        }
        // Field access, not `self.emit`: finishing the tracker above partially moved `self`.
        self.deps.events.emit(LiveEvent::State {
            session_id,
            phase: LivePhase::Ended,
            provider: LiveProvider::Gemini,
        });
    }
}
