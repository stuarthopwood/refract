# Contract: Gemini Live IPC (#2504)

Extends [spec 150's voice-ipc-v3.md](../../150-voice-live-conversation-2504/contracts/voice-ipc-v3.md) and [spec 155's gemini-voice-ipc.md](../../155-gemini-voice-provider-2931/contracts/gemini-voice-ipc.md). Everything there is unchanged. One object argument, errors as `IpcError { code, message }`, camelCase JSON, `:` in event names.

## Widened requests

| Name | Change |
| --- | --- |
| `voice.liveStart` | `{ sessionId: string; localOnce?: boolean }`. Routes through `resolve_provider(Live, localOnce)`: `gemini` opens a Gemini Live session; `local` (no key) or `localOnce` returns `live_local_unavailable` ("Local Live isn't available yet.") until spec 150's engine is on main. **Decided (Skippy, delegated by Stuart 2026-12-16).** Checks run in spec 150's order first; then `gemini_missing_key` (saved provider Gemini, no key, `localOnce` false). Gemini connection errors arrive as events, not as the request result. |
| `voice.liveStop` | unchanged; ends either path |
| `settings.setVoiceLiveVoice` | `{ voice: string }` -> full `Settings`; the one voice for every Gemini mode (amended 2026-12-21, #3046). Accepts a prebuilt name `^[A-Za-z0-9_-]{1,64}$` or the id of a stored custom voice (spec 156 FR-V2), else `invalid-argument`: a `voice_` or `voicekey_` id must be a stored custom voice, anything else must pass `is_prebuilt_name` (so `voicekey_x` is always refused, as `CustomVoiceId::parse` never stores it); the refusal log names the reason (malformed, unsaved custom id, credential-like key, not in catalog), never the value; custom ids are accepted here, and Live never receives one (see `settings.setVoiceLiveFallbackVoice`); default `Orus` |
| `settings.setVoiceLiveFallbackVoice` | `{ voice: string }` -> full `Settings` (new 2026-12-21, #3046). The user-facing setter only. `validate_live_voice` refuses a malformed name (`invalid-argument`) and any `voice_...` or `voicekey_...` id (`gemini_voice_rejected`); then a name is accepted only if it is in the last fetched `list_prebuilt` result held in memory, else `invalid-argument`. With no list fetched, only `Orus` is accepted and any other name is refused with `gemini_voice_list_not_loaded`; default `Orus`. Live uses it only when the main voice is a custom id |
| `settings.setVoiceRepliesGeminiVoice` | removed (2026-12-21, #3046). No alias; on load `voiceRepliesGeminiVoice` moves into `voiceLiveVoice` and the old Live voice into `voiceLiveFallbackVoice`, then the key is dropped (FR-011 point 9) |

## Events

| Name | Payload |
| --- | --- |
| `voice:liveState` | spec 150's payload plus `provider: 'local' \| 'gemini'`; Gemini adds states `connecting`, `reconnecting` and `thinking-tool` (waiting on `ask_personal_agent`); `reason` of `ended` widens to `idle-timeout \| limit \| error` |
| `voice:liveError` | `{ sessionId; code: GeminiErrorCode \| 'gemini_voice_rejected' \| 'live_local_unavailable'; message; canUseLocal: boolean; model?: string; status?: number; reason?: string }`. `model`, `status` (HTTP status or WebSocket close code) and `reason` (the body's `error.message`, or the plain text of a non-JSON body or close reason, with the key and URLs removed and cut to 200 characters) are omitted when absent, never sent as `null`. A failure raised before any connection was tried (no key, key store, outdated sidecar, client setup, local unavailable, agent gone) carries none of them; `offline` (connect, DNS or timeout) still carries `model`, as the dictation path does. `canUseLocal` is true only when spec 150's local Live can start (spec 150 not on main: always false, so "Use local this time" stays hidden; tasks.md T351), and gates that action. `live_local_unavailable` is shown inline with "Open Voice settings". |
| `voice:liveNotice` | `{ sessionId; kind: 'idle-timeout' \| 'limit'; message }` (rendered as a chat `notice` item: `info` for `idle-timeout`, `warning` for `limit`) |
| `voice:turnAdded` | `{ sessionId; turn: { id; liveSessionId; role: 'user' \| 'model'; text; at } }` (rendered as `voice-user` and `voice-agent` context lines) |
| `voice:delegateSent` | `{ sessionId; messageId }` sent when `ask_personal_agent` forwards a request, so the renderer marks that user message "via Gemini Live" (FR-U04); the id is kept in the voice-turn store, never in the OMP session file |

## Voice turns

Stored by `store/voice_turns.rs`, read with the Personal Agent transcript and merged by `at` then arrival order. Never written to the OMP session file. Text is never logged.

## Gemini wire (sent by Rust only)

Setup keys, per spec FR-003; audio in `audio/pcm;rate=16000`, audio out `audio/pcm;rate=24000` base64 in `inlineData`; `toolResponse.functionResponses[{ id, name: "ask_personal_agent", response: { result } | { error } }]`.

## Sidecar commands

Shared with #2932: `AudioChunk`, `AudioEnd`, `encode_pcm16`/`decode_pcm16`, `AUDIO_CHUNK_BYTES`, `PROTOCOL_VERSION` 3. Live-only commands:

| Command | Purpose |
| --- | --- |
| `LiveCaptureStart` | Streams 16 kHz `AudioChunk` events; the v2 `Stop` ends it with `AudioEnd`. |
| `LivePlay {id, seq, sampleRate, pcm}` | Queues 24 kHz PCM for playback; bounded queue, a full queue replies busy. |
| `PlayAudioFlush` | Clears queued playback (barge-in). |

Duplex is allowed only while a Live session is active; outside Live every Busy rule is unchanged.

## Security invariants (tested)

1. No event, error, log line or fixture contains the key or persona text.
2. No `LiveTransport` is created without `resolve_provider` returning `gemini`.
3. `tauri.conf.json` `connect-src` and `capabilities/` have no diff.

## Usage recorder (#2933)

Source: https://github.com/stuarthopwood/refract/issues/2504#issuecomment-7758762419 (module `src-tauri/src/usage/voice_recorder.rs`). Signature:

```rust
// Opaque handle (derives Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord); not an i64.
pub struct RowId { /* private: id, started_at_ms */ }

impl VoiceUsageRecorder {
    pub fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> RowId;
    pub fn update(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts);
    pub fn finish(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason);
    pub fn record(&self, mode: VoiceMode, provider: VoiceProvider, model: &str,
                  audio_seconds: f64, counts: VoiceCounts, reason: EndReason);
}
pub fn parse_usage_metadata(value: &serde_json::Value) -> VoiceCounts;
```

Keep the `RowId` that `start` returns and pass it to `update` and `finish`; never build one or read its parts. Rows match on id and start time, so a reused id can't overwrite another session's row.

Pairwise rule: whichever of #2933 and #2504 merges second wires the Live calls.
