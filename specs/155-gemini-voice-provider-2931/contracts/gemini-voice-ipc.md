# Contract: Gemini voice provider IPC (#2931)

The join point between the Rust slice and the renderer slice. Each side builds against this file only. Handlers follow the existing convention: one object argument (`args[0]`), errors as `IpcError { code, message }`. Wire values are lowercase; JSON keys are camelCase.

## Commands (registered beside `voice.*` in `src-tauri/src/ipc/voice_gemini.rs`)

| Command | Request | Response |
| --- | --- | --- |
| `voice.gemini.keyStatus` | `{}` | `{ "set": boolean }` |
| `voice.gemini.setKey` | `{ "key": string }` | `{ "set": true }` |
| `voice.gemini.clearKey` | `{}` | `{ "set": false }` (idempotent) |
| `voice.gemini.listModels` | `{ "mode": "live" \| "dictation" \| "replies" }` | `{ "mode": VoiceMode, "models": [{ "id": string, "displayName": string, "latest"?: true }], "defaultModelId": string \| null }`; `latest` is set on exactly one Dictation model (the newest) and is absent elsewhere |
| `voice.gemini.resolveProvider` | `{ "mode": VoiceMode, "localOnce": boolean }` | `{ "provider": "local" \| "gemini" }` |
| `settings.setVoiceProvider` | `{ "mode": VoiceMode, "provider": "local" \| "gemini" \| null }` | the full `Settings` object (`null` clears to unset) |
| `settings.setVoiceModel` | `{ "mode": VoiceMode, "model": string \| null }` | full `Settings` (`null` clears to the flagship) |
| `settings.setVoiceThinkingLevel` | `{ "level": "minimal" \| "low" \| "medium" \| "high" }` | full `Settings` |
| `settings.setVoicePersona` | `{ "persona": string }` | full `Settings` |

`settings.*` commands live in `src-tauri/src/ipc/settings_voice_gemini.rs` and emit `settings-changed` like the existing voice setters. `voice.gemini.*` never emit events.

Request rules:
- `key`: trimmed, 1 to 512 characters, no control characters. Any other value returns `invalid-argument`.
- `model`: matches `^[A-Za-z0-9._-]{1,128}$` and has no `models/` prefix; else `invalid-argument`.
- `persona`: trimmed, at most 4000 characters, no NUL; empty is allowed.
- `setVoiceProvider` with `"gemini"` and no key stored returns `gemini_missing_key`.
- `resolveProvider` follows research.md D5. It never contacts the network. It returns `gemini_missing_key` when the saved provider is `gemini` and no key is stored and `localOnce` is false.

## Errors

Returned as `IpcError`; `message` is plain English with no key, URL or raw body.

| Code | When | Renderer text key |
| --- | --- | --- |
| `gemini_missing_key` | no key stored where one is needed | "Add a Gemini API key in Settings." |
| `gemini_invalid_key` | Google answered 401, 403, or 400 with an invalid-key body | "Google rejected the Gemini API key." |
| `gemini_offline` | connect, DNS or timeout failure | "Could not reach Google. Check your connection." |
| `gemini_rate_limited` | HTTP 429 (rate or quota) | "Gemini is rate limited or out of quota." |
| `gemini_error` | any other failure; `message` includes the status | "Gemini returned an error." |
| `keystore_unavailable` | Credential Manager failed | "Windows Credential Manager is unavailable." |
| `invalid-argument` | bad request field (existing code) | shown as the message |
| `settings-write-failed` | save failed (existing code) | shown as the message |

A failure raised after a connection was tried may also carry `model` (string), `status` (the HTTP status or WebSocket close code, number) and `reason` (the body's `error.message`, or the plain text of a non-JSON body or close reason, with the key and URLs removed and cut to 200 characters). Each is omitted when unknown; `offline` (connect, DNS or timeout) carries `model` only. A failure raised before any connection was tried carries none. The Live `voice:liveError` event carries the same three fields (spec 158 contract).

## Settings keys (flat in `Settings`; see data-model.md for validation)

`voiceLiveProvider`, `voiceDictationProvider`, `voiceRepliesProvider` (absent when unset), `voiceLiveModel`, `voiceDictationModel`, `voiceRepliesModel` (absent when unset), `voiceLiveThinkingLevel` (always present, default `minimal`), `voicePersona` (always present, default `""`).

## Names

| Concept | TypeScript (`src/shared/model.ts`) | Rust (`src-tauri/src/voice/gemini/` and `store/voice_gemini.rs`) |
| --- | --- | --- |
| mode | `VoiceMode` | `VoiceMode` |
| provider | `VoiceProvider` | `VoiceProvider` |
| thinking level | `GeminiThinkingLevel` | `ThinkingLevel` |
| model entry | `GeminiModel` | `GeminiModel` |
| model list | `GeminiModelList` | `GeminiModelList` |
| error code | `GeminiErrorCode` | `GeminiError::code()` |

## Renderer bridge

`window.refract` gains: `voiceGeminiKeyStatus()`, `voiceGeminiSetKey(key)`, `voiceGeminiClearKey()`, `voiceGeminiListModels(mode)`, `voiceGeminiResolveProvider(mode, localOnce)`, `settingsSetVoiceProvider(mode, provider)`, `settingsSetVoiceModel(mode, model)`, `settingsSetVoiceThinkingLevel(level)`, `settingsSetVoicePersona(persona)`; each rejects with `{ code, message }`. The Rust slice owns the Rust handlers; the renderer slice owns the bridge wiring in `src/shared/` and the renderer, and tests against a mocked bridge using the codes above.

## Security invariants (tested)

1. No response, event or error above contains the key.
2. `settings.json` never holds the key.
3. `keyStatus` returns only `{ set }`.
4. No `GeminiClient` exists unless `resolveProvider` returned `gemini` (no client with no key).
5. `connect-src` in `src-tauri/tauri.conf.json` stays `'self' ipc: http://ipc.localhost`.
