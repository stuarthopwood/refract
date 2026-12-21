# Contract: Gemini Dictation and Spoken replies IPC (#2932)

Join point between the Rust slices and the renderer slice. Conventions as in [spec 155's contract](../../155-gemini-voice-provider-2931/contracts/gemini-voice-ipc.md): one object argument, errors as `IpcError { code, message }`, camelCase keys, lowercase wire values. Everything here is additive.

## Changed commands

| Command | Change |
| --- | --- |
| `voice.startRecording` | request gains `localOnce?: boolean` (default false). Resolves the Dictation provider with #2931's `resolve_provider`; Gemini failures that precede capture (`gemini_missing_key`) return as `IpcError`. |
| `voice.speak` | request gains `localOnce?: boolean` and `replyId` already exists. Resolves the Replies provider the same way. |

Failures that happen after the call returns (upload, synthesis) arrive as the `voice-gemini-error` event below, never as a rejected promise and never silently.

## New commands (in `src-tauri/src/ipc/voice_gemini_voices.rs`)

| Command | Request | Response |
| --- | --- | --- |
| `voice.gemini.listVoices` | `{}` | `{ "voices": [{ "id", "displayName", "descriptor": string \| null, "stock": boolean }] }` (prebuilt, API order; `stock` is set by the host from the fetched prebuilt list, so it is true for every entry returned here, and saved custom voices come from the local store; there is no hard-coded list, spec 158 FR-011; the renderer keeps no list of its own) |
| `voice.gemini.addCustomVoice` | `{ "id": string, "displayName": string }` | full `Settings` |
| `voice.gemini.removeCustomVoice` | `{ "id": string }` | full `Settings` (idempotent) |
| `voice.gemini.checkCustomVoices` | `{}` | full `Settings`; with a key, verifies each `notChecked` custom voice with `voices.get` (found: `checked`, not found: `unavailable`, kept); a typed failure leaves every status unchanged and returns that error; `gemini_missing_key` with no key |
| `voice.gemini.audition` | `{ "voiceId": string \| null }` | `{ "replyId": string }`; plays the fixed sample through the Replies path |

`addCustomVoice` validates in this order: id format (`invalid-argument`, no network, message names `voice_` and says `voicekey_` is not accepted), name rules (`invalid-argument`; trimmed, 1 to 40 characters), duplicate (`invalid-argument`), key present? With no key the voice is stored with `status: "notChecked"` and no network call; with a key, `voices.get` (`invalid-argument` with message "Google has no voice with this ID." on 404, else the typed Gemini error) and a found voice is stored `checked`. Nothing is stored unless every step passes. `settings.*` emits `settings-changed` like the existing setters.

`audition` returns `gemini_missing_key` with no key; it never changes a saved provider.

## Event

`voice-gemini-error { mode, code, message, replyId?, text? }`. `replyId` and `text` are present for `replies` (so "Use local this time" can re-speak that text through `voice.speak { localOnce: true }`). For `dictation` the renderer's "Use local this time" sets its one-shot flag for the next `voice.startRecording`.

## New and changed error codes

| Code | When | Text |
| --- | --- | --- |
| `gemini_custom_voice_unavailable` | TTS refuses a custom voice (tier or permission; shape from the T300 fixture) | "Custom voices need a paid Gemini API tier (Tier 1 or higher for text to speech)." |
| `gemini_sidecar_outdated` | the sidecar reports protocol below 3 | "The voice component is out of date. Reinstall Refract." |

The #2931 codes keep their texts. `gemini_error` for an oversized or undecodable audio response says so in the message without any body.

## Renderer bridge

`window.refract` gains `voiceGeminiListVoices()`, `voiceGeminiAddCustomVoice(id, displayName)`, `voiceGeminiRemoveCustomVoice(id)`, `voiceGeminiAudition(voiceId)`, `onVoiceGeminiError(handler)`; `voiceStartRecording` and `voiceSpeak` take the optional `localOnce`. `settingsSetVoiceRepliesGeminiVoice` is removed (2026-12-21, #3046): the one voice is set with `settingsSetVoiceLiveVoice`, and an audition plays the saved voice (`voiceGeminiAudition(null)`) or the voice named.

## Security invariants (tested, in addition to #2931's)

1. No event, response or log line carries the key, a request URL, a response body, audio bytes or transcript text beyond the delivered transcript.
2. `Settings` defaults and the fixtures directory contain no example custom-voice ID.
3. No Gemini client is built unless the resolved provider is Gemini; with Local, the fake clients record zero calls.
4. `connect-src` in `src-tauri/tauri.conf.json` is unchanged.

## Usage recorder (from #2933)

Spec 156 defines no usage command, event or type. The Gemini Dictation and Spoken-reply calls report to #2933's Rust recorder, whose API is in [issue #2932 comment 7755822581](https://github.com/stuarthopwood/refract/issues/2932#issuecomment-7755822581) and, on main, `specs/157-voice-usage-2933/contracts/voice-usage-recorder.md` (module `src-tauri/src/usage/voice_recorder.rs`): `VoiceUsageRecorder::record(mode, provider, model, audio_seconds, counts, reason)`, `parse_usage_metadata(&serde_json::Value) -> VoiceCounts`, `VoiceMode { Live, Dictation, Replies }`, `EndReason { Normal, IdleClose, Limit, Error }`. One `record` per call: `VoiceMode::Dictation` or `Replies`, `VoiceProvider::Gemini`, `EndReason::Normal` on success and `EndReason::Error` on failure; callers pass no transcript, audio, voice ID or key. Who wires the calls follows the pairwise merge-order rule (tasks T329, conditional). No renderer or IPC surface changes for usage.
