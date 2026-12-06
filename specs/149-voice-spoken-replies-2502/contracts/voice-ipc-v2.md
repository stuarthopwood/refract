# Contract: voice IPC v2 (spoken replies)

Extends [voice-ipc.md](../../148-voice-push-to-talk-2500/contracts/voice-ipc.md) (version 1, spec 148) and [ADR 0022](../../../docs/adr/0022-voice-runs-in-a-sidecar.md). Everything in version 1 is unchanged and not repeated; this file lists additions and the two places version 1 is widened. Lanes B and C build against this file in parallel.

Where [ADR 0023](../../../docs/adr/0023-spoken-replies-use-pockettts.md) listed an `audio` (PCM chunk) message, this contract has none: playback is in the sidecar (spec 149, clarification 1), so audio never crosses the IPC.

## Widened version 1 requests

| Name | Version 1 | Version 2 |
| --- | --- | --- |
| `voice.download` | args none (speech-to-text model) | `{ model?: 'stt' \| 'tts' }`, default `'stt'` so version 1 callers are unchanged; `'tts'` downloads PocketTTS; errors add `tts_model_corrupt` |
| `voice.cancelDownload` | none | `{ model?: 'stt' \| 'tts' }`, default `'stt'` |
| `voice.removeModel` | none | `{ model?: 'stt' \| 'tts' }`, default `'stt'`; `'tts'` also stops speech and turns `voiceRepliesEnabled` off |
| `VoiceStatus` | `{ model, downloadedBytes, totalBytes, ... }` | adds `tts: TtsStatus` (the version 1 fields keep meaning the speech-to-text model) |
| `voice:downloadProgress` event | `{ downloadedBytes, totalBytes }` | adds `model: 'stt' \| 'tts'` (version 1 listeners that ignore it still work) |
| `voice.startRecording` | | additionally stops speech first (FR-022); errors unchanged |

```ts
type TtsStatus = {
  model: 'missing' | 'downloading' | 'verifying' | 'ready' | 'corrupt'
  downloadedBytes: number
  totalBytes: number            // 98_337_865 for the archive
  freeBytes: number             // free space on the app data drive
  clip: null | { name: string; bytes: number }
  speaking: null | { sessionId: string; replyId: string }
}
```

## New requests (`src/shared/ipc.ts`)

| Name | Args | Result | Errors |
| --- | --- | --- | --- |
| `voice.speak` | `{ sessionId: string; replyId: string; index: number; text: string }` | `void` once the backend accepted the sentence | `not-personal-agent`, `replies-disabled`, `tts_model_missing`, `tts_model_corrupt`, `clip_missing`, `clip_invalid`, `audio_output_unavailable`, `recording-active`, `busy`, `invalid-argument`, `internal` |
| `voice.stopSpeaking` | none | `void` (idempotent; always resolves) | none |
| `voice.pickReplyClip` | none (opens the backend file dialog) | `TtsStatus` after validation and copy, or `null` if the dialog was cancelled | `clip_invalid` |
| `voice.removeReplyClip` | none | `TtsStatus` | none (stops speech and turns the toggle off) |
| `settings.setVoiceRepliesEnabled` | `{ enabled: boolean }` | settings | `tts_model_missing`, `clip_missing` when enabling without a verified model or a clip |

`index` is the zero-based sentence number within `replyId`; it lets the backend drop a duplicate or out-of-order send. `text` is one sentence of at most 600 characters (the renderer splits longer ones at the last space).

## New events (backend to renderer)

Event names use `:` because Tauri rejects `.` in event names.

| Name | Payload |
| --- | --- |
| `voice:speakState` | `{ sessionId: string; replyId: string; state: 'speaking' \| 'idle' }` (`idle` when the queue drains, on `voice.stopSpeaking`, on error, or on a forced stop) |
| `voice:speakError` | `{ sessionId: string; replyId: string; code: SpeakErrorCode; message: string }` |

`SpeakErrorCode` is `tts_model_missing | tts_model_corrupt | clip_missing | clip_invalid | audio_output_unavailable | busy | internal | not-personal-agent | recording-active | replies-disabled`. `message` never contains reply text.

## Behaviour the renderer may rely on

- `speak` does not wait for audio: it resolves when the sentence is queued. First audio follows `voice:speakState` `speaking`.
- At most one `voice:speakError` per `replyId`; after it the backend drops every later sentence of that `replyId` silently.
- `stopSpeaking` drops the queue, silences output within one playback buffer, and makes the backend ignore later `speak` calls for the same `replyId`. A new `replyId` speaks normally.
- `speak` for a `sessionId` whose row is not `SessionKind::Personal` is refused with `not-personal-agent` and sends nothing to the sidecar.
- `getStatus` is still cheap and never spawns the sidecar.
- The speech-to-text model is never loaded because of `speak`; the text-to-speech model is never loaded because of `startRecording`.

## Sidecar protocol v2

Version byte `v` is `2` on new messages; the sidecar accepts `v` 1 and 2 and answers each message in the version it was sent. Lines are newline-delimited JSON as in ADR 0022; unknown fields are ignored.

Commands (host to sidecar):

| `t` | Fields | Meaning |
| --- | --- | --- |
| `loadTts` | `id`, `dir` (model folder), `clip` (absolute path of the reference WAV), `threads` (default 2) | load PocketTTS and encode up to 10 s of the clip; replied by `ttsReady` or `error`. Sent by the backend before the first `speak` and re-sent when the clip changes |
| `speak` | `id`, `replyId`, `index`, `text` | queue one sentence; generation streams into the playback buffer through the sherpa-onnx callback |
| `speakStop` | `id` | drop the queue and stop playback; always acknowledged by `speakDone` with `reason: "stopped"` |

Events (sidecar to host):

| `t` | Fields | Meaning |
| --- | --- | --- |
| `ttsReady` | `id`, `loadMs`, `sampleRate` | the model and clip are loaded; `sampleRate` is read from the model |
| `speakStarted` | `replyId`, `index`, `firstAudioMs` | first samples of the sentence reached the output stream |
| `speakDone` | `replyId`, `index`, `reason` (`"finished"`, `"stopped"`, `"error"`), `audioMs`, `inferMs` | the sentence finished, was stopped, or failed |
| `error` | `id` (optional), `code` | as ADR 0022, with these codes added |

Error codes added: `tts_model_missing`, `tts_model_corrupt`, `clip_missing`, `clip_invalid`, `audio_output_unavailable`. A load failure maps by the same rules as ADR 0022: a missing or empty folder is `tts_model_missing`, a wrong-size or unreadable file is `tts_model_corrupt`, a missing clip file is `clip_missing`, an unreadable, empty or too-short clip is `clip_invalid`, an output-device open failure is `audio_output_unavailable`.

Rules:

- One text-to-speech job at a time; `speak` while another sentence generates is queued, in order (at most 32 queued sentences; more returns `busy`).
- Generation is `--num-threads=2` with 2 sampling steps (ADR 0023). The sidecar stays at below-normal priority.
- The sidecar logs lengths and timings on stderr only, never text or clip content (FR-023).
- `shutdown` and stdin EOF drop the queue, stop playback and exit 0, as in ADR 0022.
- A recording and speech never overlap: the host sends `speakStop` and waits for its `speakDone` before `start`; the sidecar answers `start` during playback with `busy`.

## Not in this contract

`devices` for output, volume, speed, barge-in, the turn detector and the echo reference are out of scope; #2504 extends the protocol to version 3 (ADR 0024).
