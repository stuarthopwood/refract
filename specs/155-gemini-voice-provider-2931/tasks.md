# Tasks: Voice: Gemini cloud provider foundation (#2931)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/gemini-voice-ipc.md](contracts/gemini-voice-ipc.md)
**Tests**: required (Testing HARD RULE V1); co-located, written first and seen failing.
**Slices**: Slice R (Rust, T201-T218) and Slice U (renderer, T219-T236) touch disjoint files and build against the contract in parallel. Phase 4 joins them. A task marked [P] touches a file no other open task touches.

## Phase 0: Setup

- [x] T200 Add `keyring-core` and `windows-native-keyring-store` (`cfg(windows)`) to `src-tauri/Cargo.toml`, pinned to the latest versions found at the time, per research.md D1 (Slice R)

## Phase 1: Slice R, Rust (files under `src-tauri/` only)

### Tests first

- [x] T201 [P] [US1] `src-tauri/src/voice/gemini/key_store.test.rs`: `MemoryKeyStore` set, replace, clear, clear-twice; `CredentialManagerStore` against `keyring_core::mock::Store` (set, get, delete; `set_error` maps to `keystore_unavailable`) per FR-001, US1/AC1-3
- [x] T202 [P] [US1] `src-tauri/src/voice/gemini/mod.test.rs`: `format!("{:?}", ApiKey)` and every `GeminiError` `Display` and `Debug` never contain the key per FR-002, US1/AC5
- [x] T203 [P] [US6] `src-tauri/src/voice/gemini/errors.test.rs`: table-driven `map_failure` for 401, 403, 400 with `API_KEY_INVALID`, 429, 500, transport failures; reason text truncated to 200 characters and free of the key and URL per FR-009, US6/AC2
- [x] T204 [P] [US3] `src-tauri/src/voice/gemini/models.test.rs`: Live keeps only `bidiGenerateContent` models; replies keep `tts`; dictation filter table; unsafe IDs dropped; `models/` prefix stripped; flagship is `gemini-4-live` when listed else the first model; a fake list containing a newer model includes it in the result with no code change per FR-007, FR-008, US3/AC1-2, SC-004
- [x] T205 [P] [US3] `src-tauri/src/voice/gemini/client.test.rs`: a fake `ModelsTransport` proves pagination (two pages, then the 10-page cap), the key goes in the `x-goog-api-key` header and never in the URL, and a failing transport maps to the typed error per FR-007, US3/AC3
- [x] T206 [P] [US2] `src-tauri/src/voice/gemini/resolve.test.rs`: all rows of research.md D5, including `gemini` with no key returns `MissingKey` and `local_once` consumes the flag; a counting fake proves no `GeminiClient` is constructed when the key is absent per FR-004, FR-006, SC-001, US2/AC1-4
- [x] T207 [P] [US2] `src-tauri/src/store/voice_gemini.test.rs`: defaults (providers and models absent, thinking `minimal`, persona empty); unknown provider, level and model strings rejected; persona over 4000 characters rejected; settings round-trip; serialised `Settings` contains none of the key text and the default has no persona text per FR-004, FR-010, FR-011, US4/AC1, US5/AC1-2
- [x] T208 [P] [US1] `src-tauri/src/ipc/voice_gemini.test.rs`: `keyStatus` returns only `{ "set": bool }`; after `setKey("sk-secret")` the serialised responses, the emitted settings and a scan of the written `settings.json` contain no `sk-secret`; `setKey` with an empty or oversize key returns `invalid-argument`; `clearKey` twice succeeds; `listModels` with no key returns `gemini_missing_key` before the transport is called per FR-001, FR-002, SC-003
- [x] T209 [P] [US2] `src-tauri/src/ipc/settings_voice_gemini.test.rs`: `setVoiceProvider(gemini)` with no key returns `gemini_missing_key`; setting `null` clears to unset; adding a key does not change a saved `local`; clearing the key leaves a saved `gemini`; model, level and persona validation errors carry `invalid-argument` per FR-004, FR-005, FR-010, FR-011
- [x] T210 [P] [US1] `src-tauri/tests/csp_gemini_hosts.rs`: `src-tauri/tauri.conf.json` `connect-src` equals `'self' ipc: http://ipc.localhost` and the capability files gain no Gemini or Google host per FR-014

### Implementation

- [x] T211 [US1] `src-tauri/src/voice/gemini/mod.rs`: `ApiKey` (redacted `Debug`, no `Serialize`, zero on drop) and `GeminiError` per data-model.md (makes T202 pass)
- [x] T212 [P] [US1] `src-tauri/src/voice/gemini/key_store.rs`: `KeyStore`, `CredentialManagerStore` (service `refract`, user `gemini-api-key`, Local persistence), `MemoryKeyStore` per research.md D1 (T201)
- [x] T213 [P] [US6] `src-tauri/src/voice/gemini/errors.rs`: `map_failure` and `GeminiError::code` per research.md D3 (T203)
- [x] T214 [P] [US3] `src-tauri/src/voice/gemini/models.rs`: filters, flagship table, id validation per research.md D4 (T204)
- [x] T215 [US3] `src-tauri/src/voice/gemini/client.rs`: `GeminiClient`, `ModelsTransport`, the reqwest transport, pagination (T205; depends on T211-T214)
- [x] T216 [P] [US2] `src-tauri/src/voice/gemini/resolve.rs`: `resolve_provider` per research.md D5 (T206)
- [x] T217 [US2] `src-tauri/src/store/voice_gemini.rs` plus the one flattened field and module declaration in `src-tauri/src/store/settings.rs` (stay at or under 600 lines), the validators, and persistence per data-model.md (T207)
- [x] T218 [US1] `src-tauri/src/ipc/voice_gemini.rs`, `src-tauri/src/ipc/settings_voice_gemini.rs`, registrations in `src-tauri/src/ipc/mod.rs`, `AppState` key store wiring, and the `keyring_core::set_default_store` call at start-up per the contract (T208, T209, T210; depends on T211-T217)

**Checkpoint R**: run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` for the new modules only, under the build-slot rules.

## Phase 2: Slice U, renderer (files under `src/` only; mocked bridge, no Rust needed)

### Tests first

- [ ] T219 [US1] Locate the file that holds the existing `voice*` bridge methods (`grep voiceInputStatus` or the current name) and the shared types in `src/shared/model.ts`; add the contract types and bridge methods (`VoiceMode`, `VoiceProvider`, `GeminiThinkingLevel`, `GeminiModel`, `GeminiModelList`, `GeminiErrorCode`, the Settings fields, the nine bridge methods) per contracts/gemini-voice-ipc.md "Names" and "Renderer bridge"
- [ ] T220 [P] [US1] Read `src/renderer/components/` and `docs/design/components.md`; record in the PR body which shared component serves each control (select row, text field, button, inline notice, external link, switch row). Add any missing prop to the shared component rather than copying it per FR-016
- [x] T221 [P] [US1] `src/renderer/state/voice-gemini-store.test.ts`: `refreshKeyStatus` reflects `{ set }`; the store never holds the typed key after `setKey` resolves; `clearKey` flips to not set; a rejected bridge call stores the typed error per FR-001, US1/AC1-3
- [x] T222 [P] [US3] same file `voice-gemini-store.test.ts` (new `describe`): a fake bridge list with an extra newer model appears in the store; a failed refresh keeps the last good list and records the error; a saved model missing from the list is reported as unlisted per FR-007, FR-008, SC-004, US3/AC1, AC3, AC4
- [x] T223 [P] [US6] same file (new `describe`): `useLocalThisTime(mode)` sets `localOnce[mode]` and leaves the saved provider untouched; the next `consumeLocalOnce` returns true once, then false per FR-013, US6/AC3
- [x] T224 [P] [US1] `src/renderer/features/settings/GeminiVoiceGroup.test.ts`: the key input is `type="password"`, has the accessible name "Gemini API key", the reveal toggle has `aria-pressed`, and the markup contains no stored key text per FR-003, US1/AC4
- [x] T225 [P] [US2] same file: with no key the Gemini option of each mode is disabled and the row states "Add a Gemini API key first"; with a key and an unset mode the effective provider shows Gemini; a saved `local` stays Local per FR-004, FR-005, US2/AC1-3
- [x] T226 [P] [US6] same file: the privacy notice shows when any mode is effectively Gemini and is absent when all are Local; each error code renders its plain text (an `InlineStatus` error, `role="alert"`) and a "Use local this time" button labelled with its mode, shown only for a mode whose provider is Gemini and outside any live region per FR-012, FR-013, SC-005, US6/AC1-2
- [x] T227 [P] [US4] same file: the thinking level control lists Minimal, Low, Medium, High, default Minimal, always renders, is disabled with the note "Available when Live conversation uses Gemini" (tied to the group by `aria-describedby`) when Live is not Gemini, and calls `settingsSetVoiceThinkingLevel` with the lowercase value per FR-010, US4/AC1 (ui-architect-v3 ruling)
- [x] T228 [P] [US5] `src/renderer/features/settings/PersonalAgentSection.test.ts` (extend): the Voice persona field is labelled, empty by default, shows a counter with the 4000 limit, saves through `settingsSetVoicePersona`, and the shipped defaults object has an empty persona per FR-011, US5/AC1-2
- [x] T229 [P] [US5] `src/renderer/state/voice-gemini-default-settings.test.ts`: the renderer's default `Settings` (the helper tests already use) has no provider, no model, thinking `minimal` and persona `""` per FR-011, US5/AC2

### Implementation

- [ ] T230 [US1] `src/renderer/state/voice-gemini-store.ts`: state and actions from data-model.md "Renderer-only state" (T221-T223; depends on T219)
- [ ] T231 [US1] `src/renderer/features/settings/GeminiVoiceGroup.tsx`: key row (masked, reveal toggle, set, replace, clear), per-mode provider and model pickers, thinking level, privacy notice, inline errors with "Use local this time" (T224-T227). Keep under 600 lines; split a `GeminiKeyRow.tsx` beside it if it grows past about 400 (depends on T230)
- [ ] T232 [US1] `src/renderer/features/settings/VoiceSection.tsx`: render `GeminiVoiceGroup` below Dictation, following docs/design/layout-rules.md R1-R10 (T224-T227)
- [ ] T233 [US5] `src/renderer/features/settings/PersonalAgentSection.tsx`: the Voice persona field (T228)
- [x] T234 [P] [US6] Add the effective-provider helper `effectiveProvider(settings, keySet, mode)` beside the store (mirrors research.md D5) with a table-driven test in `src/renderer/state/voice-gemini-store.test.ts`, so the notice and the picker share one rule per FR-004, FR-012
- [ ] T235 [US1] Narrow-pane check per `docs/design/layout-rules.md` pre-merge layout gate: record the checklist result in the PR body (no new test)

**Checkpoint U**: `pnpm typecheck`, then the new and changed vitest files by path only.

## Phase 3: Polish and join (after both slices land)

- [ ] T236 Run `pnpm ci:local` once; confirm `check:file-size`, `check:comment-density` and `check:ui-text` pass; confirm new files are under 600 lines
- [ ] T237 Live check on a scratch build (never the real data dir, never Stuart's real key): with a dummy key, confirm Credential Manager gains a `refract` entry that "Clear" removes, `settings.json` holds no key, and the first model list shows the invalid-key inline error with "Use local this time", as docs/rust-build.md "verify:tauri" describes
- [ ] T238 Update `docs/PLAN.md` row status for #2931 and regenerate `docs/plan.html` in the same change as the implementation PR

## Dependencies and order

- T200 before T212 and T215.
- Slice R and Slice U are independent until T237; the renderer tests use a mocked bridge built from the contract.
- Within a slice: tests first and seen failing, then implementation.
- Acceptance-to-test map: US1: T201, T202, T208, T221, T224. US2: T206, T207, T209, T225. US3: T204, T205, T222. US4: T207, T227. US5: T207, T228, T229. US6: T203, T223, T226, T234. Security: T202, T208, T210.

## Phase 4: Convergence (#3015, 2026-12-17)

FR-017 to FR-021, US7 and SC-007 to SC-009 are built by tasks T350 to T365 in [spec 158's tasks.md](../158-voice-gemini-live-2504/tasks.md#phase-6-convergence-3015-2026-12-17): Slice B (T350 to T353) for the dictation deadline and error detail, Slice M (T360 to T364) for the model filters. Numbered there because the Live lane (spec 158) and these fixes ship in one PR.
