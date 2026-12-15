# Implementation Plan: Voice: Gemini cloud provider foundation (#2931)

**Branch**: `spec/2931-gemini-voice-provider` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)
**Input**: [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/gemini-voice-ipc.md](contracts/gemini-voice-ipc.md), [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md)

## Summary

Add the Gemini provider foundation: a Rust key store (Windows Credential Manager), a model-list client with per-mode filtering and typed errors, per-mode provider, model and Live thinking-level settings, a voice persona, and the Settings UI for all of it with a privacy notice and inline errors. No audio or streaming. Two file-disjoint slices (Rust; renderer) build against the contract.

## Technical context

- **Languages**: Rust 2021 (`src-tauri/`, Tauri v2), TypeScript and React (`src/renderer`, `src/shared`).
- **New dependencies**: `keyring-core` and `windows-native-keyring-store` (Windows only, `cfg(windows)`), see research.md D1. `reqwest` 0.13 with rustls is already a dependency. `serde`, `serde_json` already present.
- **Storage**: settings in the existing settings store (flat keys); the key only in Windows Credential Manager.
- **Testing**: Rust co-located `*.test.rs` with fakes beside `src-tauri/src/voice/test_support.rs`; renderer co-located vitest `*.test.ts(x)` in the existing style (`renderToStaticMarkup` plus `vi.mock`, as in `VoiceSection.test.ts`). No cargo build or broad vitest runs in the spec PR.
- **Constraints**: Constitution Principle V (key in Rust, no CSP change, no new capability); 600-line cap (`store/settings.rs` is 598, so new settings code is a new child module); why-only comments; no `types.ts` or `constants.ts` dumping ground.

## Constitution check

| Principle | Status |
| --- | --- |
| V Tauri security baseline | Pass: FR-001, FR-002, FR-014. Key never leaves Rust; `connect-src` unchanged (tested); no new capability file entry; the HTTP client is Rust-side. |
| No god files | Pass: the Gemini module is split into five files, each well under 600 lines. |
| Reusable UI components | Pass: FR-016; tasks name the shared components. |
| Narrow-pane layout | Pass: rows follow R1-R10 blueprints; see task T235. |
| Testing (V1) | Pass: every AC maps to a co-located unit test in tasks.md. |

## Project structure

```text
specs/155-gemini-voice-provider-2931/   spec, plan, research, data-model, contracts/, tasks, analysis

src-tauri/src/voice/gemini/
  mod.rs               re-exports, GeminiError, ApiKey (redacting)
  key_store.rs         KeyStore trait, CredentialManagerStore (cfg(windows)), MemoryKeyStore (tests)
  client.rs            GeminiClient: list_models over ModelsTransport, pagination, header auth
  models.rs            models_for_mode filters, flagship table, id validation
  errors.rs            map_failure (pure), GeminiError::code
  resolve.rs           resolve_provider (research.md D5)
  *.test.rs            one per file above
src-tauri/src/store/voice_gemini.rs     VoiceGeminiSettings (flattened into Settings), validators
src-tauri/src/ipc/voice_gemini.rs       voice.gemini.* handlers
src-tauri/src/ipc/settings_voice_gemini.rs   settings.setVoiceProvider / Model / ThinkingLevel / Persona

src/shared/model.ts                     VoiceMode, VoiceProvider, GeminiThinkingLevel, GeminiModel(List), GeminiErrorCode, Settings fields, bridge types
src/renderer/state/voice-gemini-store.ts      key status, model lists, errors, localOnce
src/renderer/features/settings/GeminiVoiceGroup.tsx   key row, per-mode provider and model pickers, thinking level, notice, errors
src/renderer/features/settings/VoiceSection.tsx       renders GeminiVoiceGroup
src/renderer/features/settings/PersonalAgentSection.tsx   Voice persona field
```

Existing files touched by the Rust slice only: `src-tauri/Cargo.toml`, `src-tauri/src/store/settings.rs` (module declaration and one flattened field only), `src-tauri/src/ipc/mod.rs` (register), `src-tauri/src/voice/mod.rs` (module declaration). Renderer slice: the files under `src/` listed above plus the preload or bridge file the existing `voice*` bridge methods live in (T219 locates it).

## Design

### Rust

1. `ApiKey` wraps the key, has no `Serialize`, redacts `Debug`, and zeroes on drop. `KeyStore` is a trait so the IPC handlers take `Arc<dyn KeyStore>` from `AppState`; production wires `CredentialManagerStore`, tests wire `MemoryKeyStore`. The store is installed once at start-up with `keyring_core::set_default_store(windows_native_keyring_store::Store::new()?)`; a failure surfaces as `keystore_unavailable` on first use rather than aborting start-up.
2. `GeminiClient::new(key, transport)` is only called inside `list_models` after `KeyStore::get` returned a key and `resolve_provider` allowed Gemini. With no key `list_models` returns `MissingKey` before any client is built.
3. `list_models(mode)` pages through `models.list` (page size 1000, at most 10 pages), maps each page failure with `map_failure`, filters with `models_for_mode` and computes `defaultModelId`.
4. Settings: `VoiceGeminiSettings` is `#[serde(flatten)]` inside `Settings` with `#[serde(default)]`; validators match `settings_voice.rs` (an object argument, `invalid_argument` on bad input) and the setters follow the existing persist-and-emit pattern. `setVoiceProvider(gemini)` checks the key first.
5. `resolve_provider` is a pure function over (saved provider, key present, local_once).

### Renderer

1. `voice-gemini-store` holds the renderer-only state from data-model.md and wraps the bridge. `refreshKeyStatus` runs when Settings opens; `loadModels(mode)` runs when a Gemini mode's picker is shown, with the last good list retained on failure.
2. `GeminiVoiceGroup` (a section below Dictation in Settings > Voice) uses existing shared components (switch or select rows, text field, button, inline notice; T220 names the exact ones after reading `src/renderer/components/`). A missing component control is added to the shared folder with a prop, not hand-styled.
3. The privacy notice renders while any mode's effective provider is Gemini (saved `gemini`, or unset with a key set). It is text with an `ExternalLink`.
4. Errors render in a polite live region with a "Use local this time" button that sets `localOnce[mode]`.
5. `PersonalAgentSection` gets a labelled multi-line field with a character counter and a Save-on-blur like its siblings.

### Security and a11y

- Key field: `type="password"`, `autocomplete="off"`, accessible name "Gemini API key", reveal toggle `aria-pressed`, cleared after a save. The typed value is held in local component state only, never in a store.
- Errors and the notice are text, not colour only. Everything is keyboard reachable.

## Complexity tracking

One deviation from the issue text: `keyring-core` plus a store crate instead of the `keyring` crate (research.md D1). Same back end, the supported route for apps.
