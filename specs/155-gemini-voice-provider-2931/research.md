# Research: Gemini voice provider foundation (#2931)

Docs checked on 2026-12-15. Context7 is blocked by policy in this session, so the primary sources below were read directly.

## Sources and versions

| Source | What was checked | Result |
| --- | --- | --- |
| docs.rs `keyring` 4.2.0 | Crate shape | [VERIFIED] 4.x is a thin crate: modes `v1` and `cli` only. Its docs say applications that choose their own stores should link `keyring-core` and a specific store crate instead. |
| docs.rs `keyring-core` 1.1.0 | API and mock store | [VERIFIED] `Entry::new(service, user)`, `set_password`, `get_password`, `delete_credential`; `set_default_store(Arc<CredentialStore>)`; `keyring_core::mock::Store` is in-memory, `Cred::set_error` makes the next call fail. |
| docs.rs `windows-native-keyring-store` | Windows backend | [VERIFIED] "Windows native credential store for the keyring crate", Windows Credential Manager back end; start-up call `keyring_core::set_default_store(windows_native_keyring_store::Store::new()?)`. Default persistence is `Enterprise`; set the `persistence` modifier to `Local` so the credential does not roam [INFERENCE: confirm the modifier name at implementation]. Pin the latest version when adding it. |
| aistudio.google.com API reference "Listing models" (v1beta) | `models.list` | [VERIFIED] `GET https://generativelanguage.googleapis.com/v1beta/models`; query `pageSize` (default 50, max 1000) and `pageToken`; response `models[]` and `nextPageToken`. `Model` fields: `name` (`models/{id}`), `baseModelId`, `version`, `displayName`, `description`, `inputTokenLimit`, `outputTokenLimit`, `supportedGenerationMethods` (Pascal-case-style strings such as `generateContent`), `temperature`, `maxTemperature`, `topP`, `topK`, `thinking` (boolean). |
| aistudio.google.com Live API capabilities, model comparison | Thinking and model | [VERIFIED] `gemini-4-live` thinking is controlled by `thinkingLevel`: omit or `MINIMAL` for fast default; `LOW`, `MEDIUM`, `HIGH` for more reasoning and thought summaries; `thinkingBudget` and `XHIGH` are not supported. Default `minimal`. |
| Issue #2931, ADR 0028 | `bidiGenerateContent` filter for Live | [VERIFIED] stated by the ADR; the value is not in the page extract I read, so a recorded fixture test pins it [INFERENCE until the fixture]. |

## Decisions

### D1 Key store: `keyring-core` plus `windows-native-keyring-store`, not the `keyring` 4.x crate

The issue says "the `keyring` crate". keyring 4.x does not expose `Entry`; the supported route for an app is `keyring-core` with a store crate. Same Credential Manager back end, same ecosystem, and `keyring-core` supplies the mock store tests need. The `keyring` name stays in ADR 0028 as the ecosystem name; no ADR change is needed. Alternative: keyring 3.x (exposes `Entry`, has a `mock` module): rejected as the older line, but it is the fallback if the store crate fails to build on the toolchain.

Rust owns a `KeyStore` trait (`get`, `set`, `clear`). The production implementation wraps a `keyring_core::Entry` (service `refract`, user `gemini-api-key`). A `MemoryKeyStore` fake serves every test above the adapter; one adapter test uses `keyring_core::mock::Store` to prove the entry calls and that `set_error` maps to `keystore_unavailable`.

### D2 HTTP: existing `reqwest` 0.13 (rustls), key in the `x-goog-api-key` header

Header, not `?key=`, so no URL, error string or trace ever holds the key. A `ModelsTransport` trait lets tests return canned status and body without a network. No WebSocket crate in this slice.

### D3 Error mapping (pure function `map_failure(status, body, transport_error)`)

| Input | Error |
| --- | --- |
| no key in store | `MissingKey` (no client built, no request) |
| HTTP 401, 403 | `InvalidKey` |
| HTTP 400 and body contains `API_KEY_INVALID` | `InvalidKey` [INFERENCE: confirm with a recorded fixture] |
| HTTP 429 | `RateLimited` (quota and rate limit share one code; the message carries the body's reason text, truncated to 200 characters) |
| connect, DNS or timeout failure | `Offline` |
| any other status | `Other { status }` |

Error messages never include the key, the request URL or the raw body beyond the 200-character reason. **Amended 2026-12-17 (#3015):** every message also names the model ID and the status (or "no connection"), and carries Google's reason only after it is trimmed, truncated to 200 characters, stripped of control characters, and checked to contain neither the key nor a URL; if the check fails the reason is dropped, not redacted in place.

### D4 Model filters (`models_for_mode`, one file, table-driven tests)

IDs are `name` with the `models/` prefix removed; an ID must match `^[A-Za-z0-9._-]{1,128}$` or it is dropped.

- **Live** (amended 2026-12-17, #3015): `supportedGenerationMethods` contains `bidiGenerateContent`, the ID does not contain `translate`, and the ID is not in `LEGACY_LIVE_MODELS` (one table in `models.rs`, content set from the recorded real response). ~~`supportedGenerationMethods` contains `bidiGenerateContent`.~~
- **Spoken replies (TTS)**: ID contains `tts` and the model supports `generateContent` [INFERENCE: Google's TTS models are named `...-tts`].
- **Dictation (transcription)** (replaced 2026-12-17, #3015): ID contains `transcribe`; older versions stay. The newest by `version_key(id)` (the numeric runs of the ID compared left to right; ties and IDs with no number rank in API order [INFERENCE]) carries `latest: true`, set in Rust. ~~First rule: supports `generateContent`, ID contains neither `tts`, `embedding`, `image`, `live`, `imagen` nor `veo`.~~ Superseded: the deny-list let general models such as `gemini-4-neon` into the picker. The rule is confirmed against a fixture recorded from one real `models.list` call (IDs and methods only) approved by Stuart on #3015.
- **Flagship default**: Live prefers `gemini-4-live`; a mode with no preferred ID present takes the first model in API order. Preferences live in one table in `models.rs`.

### D5 Provider resolution (`resolve_provider(settings, key_set, mode, local_once)`)

| Saved | Key | local_once | Result |
| --- | --- | --- | --- |
| any | any | true | Local (consumes the flag) |
| `local` | any | false | Local |
| `gemini` | set | false | Gemini |
| `gemini` | missing | false | Err `MissingKey` (never a silent Local) |
| unset | set | false | Gemini |
| unset | missing | false | Local |

Only the Gemini result may construct a client.

### D6 Settings shape

Flat keys beside the existing voice keys, as `src-tauri/src/store/voice.rs` does: `voiceLiveProvider`, `voiceDictationProvider`, `voiceRepliesProvider`, `voiceLiveModel`, `voiceDictationModel`, `voiceRepliesModel`, `voiceLiveThinkingLevel`, `voicePersona`. Provider and model fields are absent when unset (`skip_serializing_if`). `store/voice.rs` is 195 lines and `store/settings.rs` is 598 (at the cap), so the new fields go in a new child module `store/voice_gemini.rs` and `settings.rs` only declares and flattens it.

### D7 Persona default

The built-in default text lives in Rust as a constant used by #2504 (`DEFAULT_VOICE_PERSONA`); the user's text is never part of `Settings::default()`. A test asserts `Settings::default()` serialises with `voicePersona` empty and that no file under `src-tauri/` or `src/` other than the constant's own file contains user persona text (the constant is the only persona text in the tree).

### D8 Privacy-notice link

The Gemini terms page `https://aistudio.google.com/docs/terms` opened through the existing `ExternalLink` component. It must not change the CSP.
