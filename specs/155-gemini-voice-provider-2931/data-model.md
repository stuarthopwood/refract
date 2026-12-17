# Data model: Gemini voice provider foundation (#2931)

Names are the exact TypeScript and Rust names both slices use. Wire values are lowercase.

## Enums

| Entity | Values | TypeScript | Rust |
| --- | --- | --- | --- |
| Voice mode | `live`, `dictation`, `replies` | `VoiceMode` | `VoiceMode` (`#[serde(rename_all = "lowercase")]`) |
| Voice provider | `local`, `gemini` | `VoiceProvider` | `VoiceProvider` |
| Thinking level | `minimal`, `low`, `medium`, `high` | `GeminiThinkingLevel` | `ThinkingLevel` |

## Settings fields (added to `Settings`, flat, beside the existing voice keys)

| JSON key | TypeScript (in `Settings`) | Rust field (in `VoiceGeminiSettings`) | Default | Validation |
| --- | --- | --- | --- | --- |
| `voiceLiveProvider` | `voiceLiveProvider?: VoiceProvider` | `live_provider: Option<VoiceProvider>` | absent (unset) | `local` or `gemini`; `gemini` needs a key |
| `voiceDictationProvider` | `voiceDictationProvider?: VoiceProvider` | `dictation_provider` | absent | same |
| `voiceRepliesProvider` | `voiceRepliesProvider?: VoiceProvider` | `replies_provider` | absent | same |
| `voiceLiveModel` | `voiceLiveModel?: string` | `live_model: Option<String>` | absent (flagship) | `^[A-Za-z0-9._-]{1,128}$`, no `models/` prefix |
| `voiceDictationModel` | `voiceDictationModel?: string` | `dictation_model` | absent | same |
| `voiceRepliesModel` | `voiceRepliesModel?: string` | `replies_model` | absent | same |
| `voiceLiveThinkingLevel` | `voiceLiveThinkingLevel: GeminiThinkingLevel` | `live_thinking_level: ThinkingLevel` | `minimal` | one of the four values |
| `voicePersona` | `voicePersona: string` | `persona: String` | `""` | trimmed, at most 4000 chars, no NUL |

The API key is not a settings field and is never serialised anywhere.

## Runtime shapes (IPC, see the contract)

- `GeminiKeyStatus` = `{ set: boolean }`.
- `GeminiModel` = `{ id: string; displayName: string; latest?: boolean }` (`id` has no `models/` prefix; `latest` is true on exactly one Dictation model, the newest ID containing `transcribe`, and absent elsewhere).
- `GeminiModelList` = `{ mode: VoiceMode; models: GeminiModel[]; defaultModelId: string | null }`.
- `GeminiErrorCode` = `gemini_missing_key | gemini_invalid_key | gemini_offline | gemini_rate_limited | gemini_error | keystore_unavailable`.

## Rust-only types

- `ApiKey(String)`: no `Serialize`, `Debug` prints `ApiKey(<redacted>)`, zeroed on drop.
- `KeyStore` trait: `get() -> Result<Option<ApiKey>, KeyStoreError>`, `set(&ApiKey)`, `clear()` (idempotent).
- `GeminiError` enum: `MissingKey`, `InvalidKey`, `Offline`, `RateLimited { reason }`, `Other { status }`, `KeyStore`.
- `ModelsTransport` trait: one `list_page(key, page_token) -> Result<RawPage, TransportFailure>`.

## Renderer-only state (in `voice-store`, never persisted)

- `geminiKeySet: boolean | null` (`null` until first read).
- `geminiModels: Partial<Record<VoiceMode, GeminiModelList>>` (last known good per mode).
- `geminiError: Partial<Record<VoiceMode, GeminiError>>`.
- `localOnce: Partial<Record<VoiceMode, true>>` (the "Use local this time" flag; consumed by the next request for that mode).

## State transitions

- Key: not set -> set (setKey) -> set (replace) -> not set (clearKey). Saved providers never change.
- Effective provider: see research.md D5.
