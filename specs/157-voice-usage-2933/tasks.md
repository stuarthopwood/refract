# Tasks: Usage: Voice section (#2933)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), contracts/.
**Tests**: required (Testing HARD RULE V1); co-located, written first and seen failing.
**Slices**: Slice R (Rust, T301-T318) and Slice U (renderer, T319-T330) touch disjoint files and build against the IPC contract. Phase 4 joins them. [P] marks a task touching a file no other open task touches.

## Shared files (additive only)

These files are also touched by sibling lanes #2932 and #2504; changes here stay additive (new function, new field, new match arm) and never reorder or rename existing items: `src-tauri/src/store/settings.rs` known-keys, `src-tauri/src/store/voice.rs`, `src-tauri/src/ipc/voice.rs`, `src/shared/model.ts`. This slice expects to touch only `voice/manager.rs`, `voice/service_tts.rs`, `usage/*`, `ipc/usage.rs`, `src/shared/ipc-usage.ts` and the usage renderer folder; if a shared file is needed, rebase first and keep the diff additive.

## Phase 1: Slice R, Rust (under `src-tauri/` only)

### Tests first

- [ ] T301 [P] [US4] `src-tauri/src/usage/schema.test.rs`: build a version 7 database with seeded old rows, open it, assert `user_version` 8, `voice_usage` exists, every old table and row unchanged; opening twice is idempotent per FR-001, SC-001, US4/AC5
- [ ] T302 [P] [US3] `src-tauri/src/usage/voice_prices.test.rs`: one worked-example test per price row in research.md (0.24, 0.003375, 0.0901 and 0.1802 USD), date boundary 2026-12-31 vs 2027-01-01, unknown model returns `None`, date before the first row returns `None` per FR-006, SC-002, US3/AC1-2,5
- [ ] T303 [P] [US4] `src-tauri/src/usage/voice_recorder.test.rs`: with `FakeClock` and fake usage metadata, `record` for Live, Dictation and Replies writes one row each with the right mode, provider, model and seconds per FR-004, US4/AC3
- [ ] T304 [P] [US4] same file: `start` then repeated `update` leaves one row with the last counts; no `finish` and then a simulated start-up close leaves the row with end reason `error` and the last counts; `finish(error)` keeps counts per D6, US4/AC1-2
- [ ] T305 [P] [US4] same file: local `record` writes tokens 0 and cost 0 with provider `local` per FR-007, US4/AC4
- [ ] T306 [P] [US3] same file: unknown model writes `NULL` cost and non-zero tokens survive per FR-006, US3/AC2
- [ ] T307 [P] [US5] same file: the written row's column set equals the allow-list in data-model.md exactly and a seeded row contains no extra text per FR-010, SC-003, US5/AC1
- [ ] T308 [P] [US4] `src-tauri/src/usage/voice_metadata.test.rs`: `parse_usage_metadata` on a fake Live `LiveUsageMetadata` (per-modality `promptTokensDetails`, `responseTokensDetails`, `thoughtsTokenCount`), on a `generateContent` shape, and with missing details (zeros) per FR-005, D10
- [ ] T309 [P] [US1] `src-tauri/src/usage/voice_queries.test.rs`: totals per mode and provider for a range, by-day rows sorted by local day, a mixed total reports `unknownCostCount`, rows outside the range excluded, empty range returns `hasAny: false` per FR-008, US1, US2, US3/AC3
- [ ] T310 [P] [US1] `src-tauri/src/ipc/usage_voice.test.rs`: `usage.voiceSummary` and `usage.voiceByDay` take only the date range and ignore model, project and reasoning filters, and the serialised response has no audio, transcript, voice ID or key field per FR-008, US2/AC3, US5
- [ ] T311 [P] [US5] `src-tauri/tests/csp_voice_usage.rs`: `tauri.conf.json` `connect-src` and the capability files are unchanged by this slice per SC-004, Constitution V
- [ ] T312 [P] [US4] `src-tauri/src/voice/manager.test.rs` (or its existing co-located test file): local Dictation of a fixed fake-clock duration writes one `dictation`/`local` row with 0 tokens and cost 0 per FR-007
- [ ] T313 [P] [US4] `src-tauri/src/voice/service_tts.test.rs` (or existing): local Spoken reply writes one `replies`/`local` row per FR-007

### Implementation

- [ ] T314 [US4] `src-tauri/src/usage/schema.rs` (or `schema_voice.rs` if `schema.rs` is baselined by `check:file-size`): `MIGRATE_7_TO_8`, `USER_VERSION` 8 (T301)
- [ ] T315 [P] [US3] `src-tauri/src/usage/voice_prices.rs`: price table with effective dates and `estimate_cost`, citing https://aistudio.google.com/docs/pricing (T302, T306)
- [ ] T316 [US4] `src-tauri/src/usage/voice_recorder.rs`, `voice_metadata.rs` and the `Msg::Voice` variant plus handling in `usage/service.rs` (T303-T308; depends on T314, T315)
- [ ] T317 [P] [US1] `src-tauri/src/usage/voice_queries.rs`, and `ipc/usage_voice.rs` with registration in `ipc/usage.rs` (T309, T310; depends on T314)
- [ ] T318 [US4] wire local Dictation in `voice/manager.rs` and local Spoken replies in `voice/service_tts.rs` through `record`, additive only (T312, T313; depends on T316)

**Checkpoint R**: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` for the new modules only, under the build-slot rules.

## Phase 2: Slice U, renderer (under `src/` only; mocked bridge)

### Tests first

- [ ] T319 [P] [US1] `src/renderer/features/usage/format.test.ts`: `formatMinutes` (0, under 1, 59.5, 61, 600) and unit text per decision 12
- [ ] T320 [P] [US1] `src/renderer/components/StatCard.test.tsx`: optional `detail` renders when given and is absent otherwise per decision 8
- [ ] T321 [P] [US1] `src/renderer/state/usage-store.test.ts`: voice results load, refetch on range change, ignore other filters per FR-008
- [ ] T322 [US1] `src/renderer/features/usage/UsageVoiceSection.test.tsx`: data state (three cards in order Live, Dictation, Spoken replies, minutes, audio tokens, "Est." cost, `detail`), chart plus table with identical figures, filter note, footnote with `ExternalLink` per US1/AC1, US2, US3/AC4
- [ ] T323 [US1] same file: empty section state text exactly as decision 11; a mode with no use shows `0 min` and "No use in this range" per US1/AC2-3
- [ ] T324 [US3] same file: unknown cost renders "Unknown"; mixed total reads `est. $0.04 + unknown`; every cost label contains "Est." or "est." per US3/AC2-4
- [ ] T325 [P] [US1] `src/renderer/features/usage/UsageView.test.tsx`: the Voice section sits after the token mix chart and before the frustration card, renders in the page's empty branches, and the page keeps one polite live region per decision 7, 12

### Implementation

- [ ] T326 [P] [US1] `src/shared/ipc-usage.ts`: `VoiceSummary`, `VoiceDayRow` and bridge methods per the IPC contract
- [ ] T327 [P] [US1] `src/renderer/state/usage-store.ts`: voice slice (T321)
- [ ] T328 [P] [US1] `src/renderer/features/usage/format.ts` `formatMinutes` and `StatCard` `detail` prop (T319, T320)
- [ ] T329 [US1] `src/renderer/features/usage/UsageVoiceSection.tsx` from shared components only (T322-T324; depends on T326-T328)
- [ ] T330 [US1] mount in `UsageView.tsx` per decision 7 (T325; depends on T329)

**Checkpoint U**: `pnpm typecheck`, the new Vitest files, `check:*` scripts, `check:ui-text`.

## Phase 3: Join and verify

- [ ] T331 [US1-US5] `pnpm ci:local` under the build-slot rules, then a live check of the Usage page with seeded rows (empty, data, unknown cost) and screenshots
- [ ] T332 [US5] Not verified: real `usageMetadata` responses; record the first real response from #2932 or #2504 and confirm field names, cumulative counts (D11) and price tier labels (research.md notes)
- [ ] T333 Update `docs/PLAN.md` row for #2933 to Done and rebuild `docs/plan.html`

## Acceptance-to-test map

US1: T309, T310, T322, T323, T325. US2: T309, T310, T322. US3: T302, T306, T309, T324. US4: T301, T303-T306, T308, T312, T313. US5: T307, T310, T311. File-size cap and why-only comments: `check:file-size`, `check:comment-density` in T331.
