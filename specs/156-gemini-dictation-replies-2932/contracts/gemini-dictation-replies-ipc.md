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
| `voice.gemini.listVoices` | `{}` | `{ "voices": [{ "id", "displayName", "descriptor": string \| null }] }` (prebuilt, API order) |
| `voice.gemini.addCustomVoice` | `{ "id": string, "displayName": string }` | full `Settings` |
| `voice.gemini.removeCustomVoice` | `{ "id": string }` | full `Settings` (idempotent) |
| `voice.gemini.audition` | `{ "voiceId": string \| null }` | `{ "replyId": string }`; plays the fixed sample through the Replies path |
| `settings.setVoiceRepliesGeminiVoice` | `{ "voiceId": string \| null }` | full `Settings` (`null` = default) |

`addCustomVoice` validates in this order: id format (`invalid-argument`, no network, message names `voice_` and says `voicekey_` is not accepted), name rules (`invalid-argument`), duplicate (`invalid-argument`), key present (`gemini_missing_key`), `voices.get` (`invalid-argument` with message "Gemini does not know that voice ID." on 404, else the typed Gemini error). Nothing is stored unless every step passes. `settings.*` emits `settings-changed` like the existing setters.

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

`window.refract` gains `voiceGeminiListVoices()`, `voiceGeminiAddCustomVoice(id, displayName)`, `voiceGeminiRemoveCustomVoice(id)`, `voiceGeminiAudition(voiceId)`, `settingsSetVoiceRepliesGeminiVoice(voiceId)`, `onVoiceGeminiError(handler)`; `voiceStartRecording` and `voiceSpeak` take the optional `localOnce`.

## Security invariants (tested, in addition to #2931's)

1. No event, response or log line carries the key, a request URL, a response body, audio bytes or transcript text beyond the delivered transcript.
2. `Settings` defaults and the fixtures directory contain no example custom-voice ID.
3. No Gemini client is built unless the resolved provider is Gemini; with Local, the fake clients record zero calls.
4. `connect-src` in `src-tauri/tauri.conf.json` is unchanged.
