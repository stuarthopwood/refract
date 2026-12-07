# Contract: voice IPC v3 (live conversation)

Extends [voice-ipc-v2.md](../../149-voice-spoken-replies-2502/contracts/voice-ipc-v2.md) (spoken replies, spec 149), [voice-ipc.md](../../148-voice-push-to-talk-2500/contracts/voice-ipc.md) (version 1, spec 148), [ADR 0022](../../../docs/adr/0022-voice-runs-in-a-sidecar.md) and [ADR 0024](../../../docs/adr/0024-live-turn-taking-uses-silero-vad-and-software-echo-cancellation.md). Everything in versions 1 and 2 is unchanged and not repeated; this file lists additions and the places an earlier version is widened. Lanes B and C build against this file in parallel.

ADR 0024 names `turn` (`start`, `end`, `silenceMs`), `interrupted` (`spokenSentences`) and a `mode` command. This contract fixes their fields and adds `liveStart`, `liveStop`, `liveReady` and `liveEnded` so a conversation has an explicit lifetime. Nothing here carries audio: capture, the voice activity detector (VAD), echo cancellation and playback all stay in the sidecar.

## Widened earlier requests and events

| Name | Earlier | Version 3 |
| --- | --- | --- |
| `VoiceStatus` | `{ model, ..., tts }` | adds `live: LiveStatus` |
| `voice:transcript` event | `{ sessionId, text, audioMs, inferMs }` | adds optional `turnId: string`. Present: the text of a live turn (the renderer sends it as a message). Absent: a push-to-talk transcript (the renderer inserts it into the composer, spec 148). |
| `VoiceErrorCode` (`voice:error`, request errors) | codes of versions 1 and 2 | adds `vad_model_missing`, `vad_model_corrupt`, `live-disabled`, `live-active`; `not-personal-agent` and `recording-active` (already used by speech requests) are now valid on live requests too |
| `voice.startRecording` | stops speech first (spec 149) | additionally returns `live-active` while a conversation runs and sends nothing to the sidecar |
| `voice.speak` | refuses `replies-disabled` unless `voiceRepliesEnabled` | allowed when `voiceRepliesEnabled` is true **or** a conversation is active for that `sessionId` (live mode speaks replies whatever the Spoken replies toggle says) |
| `voice.download`, `voice.cancelDownload`, `voice.removeModel` | `model?: 'stt' \| 'tts'` (v2) | `model?: 'stt' \| 'tts' \| 'vad'`; `'vad'` is the 644 KB Silero file, fetched by the same downloader with a pinned SHA-256 (it is a model weight, so the epic rule "never bundled in the installer" applies); `removeModel` (any model) and `voice.removeReplyClip` additionally end a running conversation (`reason: 'model-removed'`) and turn `voiceLiveEnabled` off |
| `voice.stopSpeaking` | stops speech | unchanged. During a conversation it stops only the current reply; the conversation keeps listening |

```ts
type LiveStatus = {
  active: null | { sessionId: string; phase: 'preparing' | 'listening'; bargeIn: 'voice' | 'key' }
  vad: { model: 'missing' | 'downloading' | 'ready' | 'corrupt'; downloadedBytes: number; totalBytes: number }
  // `vad` is read from disk by size and SHA-256 and never spawns the sidecar
}
```

`phase: 'listening'` covers every moment after the microphone opened (hearing, thinking and speaking are derived by the renderer from `voice:turn`, the Session status and `voice:speakState`).

## New requests (`src/shared/ipc.ts`)

| Name | Args | Result | Errors |
| --- | --- | --- | --- |
| `voice.liveStart` | `{ sessionId: string }` | `void` once the backend accepted the start (the sidecar may still be preparing; `voice:liveState` `preparing` then `listening` follow) | `live-disabled`, `not-personal-agent`, `model_missing`, `model_corrupt`, `tts_model_missing`, `tts_model_corrupt`, `clip_missing`, `clip_invalid`, `vad_model_missing`, `vad_model_corrupt`, `recording-active`, `live-active`, `mic_unavailable`, `audio_output_unavailable`, `invalid-argument`, `internal` |
| `voice.liveStop` | none | `void` (idempotent; always resolves; the end is reported by `voice:liveState` `ended`) | none |
| `voice.liveInterrupt` | none | `void` (idempotent; always resolves; sends `interrupt` to the sidecar only while a half-duplex conversation is speaking, otherwise does nothing; the push-to-talk chord calls it instead of `startRecording` in that state) | none |
| `settings.setVoiceLiveEnabled` | `{ enabled: boolean }` | settings | `model_missing`, `tts_model_missing`, `clip_missing`, `vad_model_missing` when enabling without a verified speech-to-text model, speech model, clip and Silero file; turning it off ends a running conversation |
| `settings.setVoiceLiveSilenceMs` | `{ ms: number }` | settings | `invalid-argument` unless an integer from 500 to 2000 |
| `settings.setVoiceLiveOutput` | `{ output: 'speakers' \| 'headphones' }` | settings | `invalid-argument` |

`voice.liveStart` checks its preconditions in the order its errors are listed above and returns the first that fails, so a Project Session is refused with `not-personal-agent` before any model is looked at and nothing is spawned for a refusal.

Settings keys: `voiceLiveEnabled` (false), `voiceLiveSilenceMs` (800), `voiceLiveOutput` (`"speakers"`).

## New events (backend to renderer)

Event names use `:` because Tauri rejects `.` in event names.

| Name | Payload |
| --- | --- |
| `voice:liveState` | `{ sessionId: string; state: 'preparing' \| 'listening' \| 'ended'; bargeIn?: 'voice' \| 'key'; reason?: LiveEndReason; fallback?: 'echo-loop' \| 'no-echo-canceller' }`. `bargeIn` is sent with every `listening`; `fallback` is sent with a `listening` whose `bargeIn` is `'key'` because the sidecar chose half-duplex (at start, or later after an echo loop). `reason` is sent with `ended`. |
| `voice:turn` | `{ sessionId: string; turnId: string; state: 'start' \| 'end' }`. The transcript follows `end` as `voice:transcript` with the same `turnId`. |
| `voice:interrupted` | `{ sessionId: string; replyId: string; spokenSentences: number }` |

`LiveEndReason` is `user | toggle-off | session-stopped | idle-timeout | model-removed | error`. When `reason` is `error`, a `voice:error` with the same `sessionId` carries the code. `message` never contains transcript or reply text.

## Behaviour the renderer may rely on

- `liveStart` is the only thing that opens the microphone for live mode. `getStatus` stays cheap and never spawns the sidecar (specs 148, 149).
- Exactly one `voice:liveState` `ended` per conversation, whatever the cause, and no `voice:turn` or `voice:transcript` after it.
- Every `voice:turn` `start` is followed by exactly one `end`, unless the conversation ends first (`ended` then closes it). Each `end` is followed by at most one `voice:transcript` with that `turnId`; none when the turn's text is empty after trimming.
- `voice:interrupted` arrives after the backend has silenced output and before the `voice:turn` `start` of the interrupting speech. `spokenSentences` counts sentences of `replyId`, from index 0, whose last sample has drained from the playback buffer; a sentence that was only generated or queued does not count. After it the backend ignores every later `speak` for that `replyId` (as after `stopSpeaking`); a new `replyId` speaks normally.
- The interrupting speech is the next turn; the sidecar keeps a 500 ms pre-roll so its first words are not lost.
- The renderer never sees audio.
- A conversation and a push-to-talk recording never overlap: `voice.startRecording` during a conversation returns `live-active`; `voice.liveStart` during a recording returns `recording-active`.
- Only the Personal Agent can start a conversation: a `sessionId` whose row is not `SessionKind::Personal` is refused with `not-personal-agent`, and nothing reaches the sidecar.
- With `voiceLiveOutput` `'headphones'` echo cancellation and the barge-in grace window are off; the renderer sees only the `bargeIn` value.
- A conversation ends itself after 300 s with no speech from the user and none from the agent (`idle-timeout`), so an unattended microphone never stays open.

## Sidecar protocol v3

Version byte `v` is `3` on new messages; the sidecar accepts `v` 1, 2 and 3 and answers each message in the version it was sent. Lines are newline-delimited JSON as in ADR 0022; unknown fields are ignored.

Commands (host to sidecar):

| `t` | Fields | Meaning |
| --- | --- | --- |
| `mode` | `id`, `output` (`"speakers"` or `"headphones"`), `silenceMs` (500 to 2000, default 800) | set the live parameters; allowed before `liveStart` and while live (`silenceMs` applies from the next turn; `output` applies at the next `liveStart`); acknowledged by `modeSet` |
| `liveStart` | `id`, `vad` (absolute path of the Silero model file) | open the microphone and start turn detection; loads the speech-to-text model and the VAD if not loaded (the host has sent `loadTts` first, as in spec 149); replied by `liveReady` or `error`. Refused with `busy` while a push-to-talk recording runs |
| `liveStop` | `id` | stop capture, drop the open turn without a transcript, stop speech; acknowledged by `liveEnded` |
| `interrupt` | `id` | half-duplex only: behave as a barge-in with no speech (the host sends it from the push-to-talk chord while the agent speaks); replied by `interrupted`. Ignored with `busy` when nothing is speaking |

Events (sidecar to host):

| `t` | Fields | Meaning |
| --- | --- | --- |
| `modeSet` | `id`, `echoCancel` (`true` or `false`) | the mode was accepted; `echoCancel` is `false` when `output` is `headphones` or the echo canceller failed to initialise |
| `liveReady` | `id`, `loadMs`, `bargeIn` (`"voice"` or `"key"`), `fallback` (optional, `"no-echo-canceller"`) | the microphone is open and the VAD runs; `bargeIn` is the mode actually in force (`"key"` for headphones is not a fallback: with headphones there is no echo to cancel, so `bargeIn` is `"voice"`) |
| `bargeInChanged` | `bargeIn` (`"key"`), `fallback` (`"echo-loop"`) | the sidecar fell back to half-duplex mid-conversation (see rules) |
| `turn` | `turnId`, `state` (`"start"` or `"end"`), `silenceMs` (the timer used, on `end`), `audioMs` (speech length, on `end`) | one user turn. `start` is sent when speech has lasted 0.3 s on the echo-cancelled signal; `end` when the VAD has reported no speech for `silenceMs`. A speech burst under 0.3 s sends nothing |
| `transcript` | as ADR 0022 plus `turnId` | the text of one turn, after `turn` `end`: the segments transcribed during the turn joined with single spaces |
| `interrupted` | `replyId`, `spokenSentences`, `latencyMs` (from the end of the 0.3 s qualifying speech to output silence) | the sidecar stopped generation, flushed playback and opens a turn from the interrupting speech |
| `liveEnded` | `id`, `reason` (`"stopped"` or `"error"`) | capture closed |
| `error` | `id` (optional), `code` | as ADR 0022, with `vad_model_missing` (missing or empty Silero file) and `vad_model_corrupt` (wrong size) added |

Rules:

- The turn detector is Silero VAD through the sherpa-onnx VAD C API (ADR 0024), 16 kHz mono, one thread, below-normal priority. A turn ends only after `silenceMs` of no speech.
- Segment-wise transcription (ADR 0024 consequence): when the VAD closes a speech segment inside a turn (0.3 s of silence), the sidecar transcribes it at once on a worker; at `turn` `end` only the last segment is left. At most one transcription runs at a time; segments queue in order. A segment already transcribed is never discarded when speech resumes before the timer; it belongs to the same turn.
- A turn is capped at 120 s: the sidecar ends it and opens a new one if speech continues.
- Echo cancellation (`sonora`, ADR 0024) runs only while playback is active, with the audio being played as its render reference; the VAD always reads the cancelled signal. With `output: "headphones"` it never runs.
- Barge-in (`bargeIn: "voice"`): while a sentence plays, a VAD speech segment of at least 0.3 s on the cancelled signal is an interruption, except during the first 300 ms after `speakStarted` in `"speakers"` mode (the grace window; length confirmed by T210). The sidecar (1) returns 0 from the generation callback, (2) clears the playback buffer, (3) sends `interrupted`, (4) opens a turn from the 500 ms pre-roll plus the speech so far. No minimum-word gate (ADR 0024).
- Echo-loop guard: an interruption whose turn ends with empty text counts as suspect; two suspect interruptions in a row make the sidecar switch to half-duplex for the rest of the conversation and send `bargeInChanged`.
- Half-duplex (`bargeIn: "key"`): while playback is active, microphone frames are dropped before the VAD; `interrupt` stops speech; the next speech opens a turn as normal. The sidecar starts in this mode when the echo canceller cannot initialise.
- Playback state is the sidecar's: `playback.rs` gains a per-sentence drained-sample counter, which is the source of `spokenSentences`.
- A conversation and a push-to-talk recording never overlap: `start` during live and `liveStart` during a recording both return `busy`. `speak`, `speakStop` and spoken replies work during live.
- `liveStop`, `shutdown` and stdin EOF stop capture, drop the open turn, stop playback and, for the last two, exit 0 as in ADR 0022 (`liveStop` keeps the process; the 120 s idle timer applies afterwards).
- The sidecar logs lengths, timings, `silenceMs`, `echoCancel`, the barge-in latency and the mode on stderr only, never text, audio or clip content (FR-023).

## Not in this contract

A semantic end-of-turn model (Smart Turn), a word-count gate on barge-in, WASAPI communications-mode echo cancellation, input or output device pickers, and live mode for any Session other than the Personal Agent. A later slice that needs them bumps the contract to version 4.
