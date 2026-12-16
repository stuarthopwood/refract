# Tasks: Usage: Voice section (#2933)

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [quickstart.md](quickstart.md), contracts/.
**Tests**: required (Testing HARD RULE V1); co-located, written first and seen failing.
**Format**: `- [ ] T### [P] [US#] description with path`. [P] marks a task touching a file no other open task touches. IDs run in execution order.
**Slices**: the Rust tasks (`src-tauri/`) and renderer tasks (`src/`) touch disjoint files and build against the IPC contract, so they can run in parallel inside each phase.

## Shared files (additive only)

These files are also touched by sibling lanes #2932 and #2504; changes here stay additive (new function, new field, new match arm) and never reorder or rename existing items: `src-tauri/src/store/settings.rs` known-keys, `src-tauri/src/store/voice.rs`, `src-tauri/src/ipc/voice.rs`, `src/shared/model.ts`. This slice expects to touch only `voice/manager.rs`, `voice/service_tts.rs`, `usage/*`, `ipc/usage.rs`, `src/shared/ipc-usage.ts` and the usage renderer folder; if a shared file is needed, rebase first and keep the diff additive. Do not touch `src/shared/model.ts` (at its 600-line cap on #2932); new shared types go in `src/shared/ipc-usage.ts`, or a new `src/shared/voiceUsage.ts` beside it if that file would pass 600 lines.

## Phase 1: Setup

- [ ] T001 Declare the new modules (`voice_prices`, `voice_recorder`, `voice_metadata`, `voice_queries`) in `src-tauri/src/usage/mod.rs` and `usage_voice` in `src-tauri/src/ipc/mod.rs`, each as an additive `mod` line with its file created empty; no existing line moves

## Phase 2: Foundational (blocks every story)

- [ ] T002 [P] `src-tauri/src/usage/schema.test.rs`: build a version 7 database with seeded old rows, open it, assert `user_version` 8, `voice_usage` exists, every old table and row unchanged, opening twice is idempotent (FR-001, SC-001, US4/AC5)
- [ ] T003 `src-tauri/src/usage/schema.rs` (363 lines, not baselined; D14): `MIGRATE_7_TO_8` creating `voice_usage` with `mode` CHECK in (`live`, `dictation`, `replies`), `provider` CHECK in (`gemini`, `local`), `end_reason` TEXT NOT NULL CHECK in (`normal`, `idle_close`, `limit`, `error`), `audio_seconds` REAL NOT NULL DEFAULT 0, token columns INTEGER NOT NULL DEFAULT 0, `est_cost_usd` REAL nullable, `price_date` TEXT nullable, index `voice_usage_started` on `started_at_ms`; `USER_VERSION` 8 (T002)
- [ ] T004 [P] `src-tauri/src/usage/voice_prices.test.rs`: one worked-example test per price row in research.md (0.24, 0.003375, 0.0901 and 0.1802 USD) to within 1e-9, date boundary 2026-12-31 vs 2027-01-01, unknown model returns `None`, date before the first row returns `None` (FR-006, SC-002, US3/AC1,5)
- [ ] T005 `src-tauri/src/usage/voice_prices.rs`: `PriceRow` table with effective dates, `estimate_cost(model, date, counts) -> Option<(f64, &str)>` returning cost and `price_date`, citing https://aistudio.google.com/docs/pricing; the table uses the first price block per model (T004; research.md notes on unlabelled tiers)
- [ ] T006 [P] `src/shared/ipc-usage.ts`: `VoiceSummary`, `VoiceModeTotals`, `VoiceDayRow` and the `usage.voiceSummary`, `usage.voiceByDay` bridge methods exactly as in [contracts/voice-usage-ipc.md](contracts/voice-usage-ipc.md); cost fields `number | null` (or `src/shared/voiceUsage.ts` if `ipc-usage.ts` would pass 600 lines; never `model.ts`)

**Checkpoint**: migration, price table and shared IPC types exist; stories can start.

## Phase 3: User Story 1 - See voice minutes, tokens and estimated cost (P1)

**Goal**: the Usage page shows a Voice section with Live, Dictation and Spoken replies cards. **Independent test**: seed rows through the recorder with a fake clock, query through the IPC functions, render the section.

### Tests first

- [ ] T007 [P] [US1] `src-tauri/src/usage/voice_queries.test.rs`: `voice_summary` totals per mode and provider for a range, rows outside the range excluded, empty range returns `hasAny: false` (FR-008, US1/AC1-3)
- [ ] T008 [P] [US1] `src-tauri/src/ipc/usage_voice.test.rs`: `usage.voiceSummary` takes only `range`, `from`, `to` and ignores `project`, `model`, `reasoning`, `agentType`, `sessionDir`, `sessionFile` (D12; FR-008, US2/AC3)
- [ ] T009 [P] [US1] `src/renderer/features/usage/format.test.ts`: `formatMinutes` (0, under 1, 59.5, 61, 600) and unit text per decision 12
- [ ] T010 [P] [US1] `src/renderer/components/StatCard.test.tsx`: optional `detail` renders when given and is absent otherwise (decision 8)
- [ ] T011 [P] [US1] `src/renderer/state/usage-store.test.ts`: voice results load, refetch on range change, ignore other filters (FR-008)
- [ ] T012 [US1] `src/renderer/features/usage/UsageVoiceSection.test.tsx`: three cards in order Live, Dictation, Spoken replies with minutes, audio tokens, "Est." cost and `detail`; a mode with no use shows `0 min` and "No use in this range"; empty section text exactly as decision 11 (US1/AC1-3)
- [ ] T013 [P] [US1] `src/renderer/features/usage/UsageView.test.tsx`: the Voice section sits after the token mix chart and before the frustration card, renders in the page's empty branches, and the page keeps one polite live region (decisions 7, 12; US1/AC4)

### Implementation

- [ ] T014 [US1] `src-tauri/src/usage/voice_queries.rs`: `voice_summary(conn, &Filters, &QueryCtx)` using `Filters::window` and `validate` (T007; D12)
- [ ] T015 [US1] `src-tauri/src/ipc/usage_voice.rs`: `usage.voiceSummary` handler, registered in `src-tauri/src/ipc/usage.rs` beside the existing commands (T008; depends on T014)
- [ ] T016 [P] [US1] `src/renderer/features/usage/format.ts` `formatMinutes`, and `src/renderer/components/StatCard.tsx` optional `detail` prop (T009, T010)
- [ ] T017 [P] [US1] `src/renderer/state/usage-store.ts`: voice slice (T011; depends on T006)
- [ ] T018 [US1] `src/renderer/features/usage/UsageVoiceSection.tsx`: `ScreenSection` with three `StatCard`s and the empty state, from shared components only (T012; depends on T016, T017)
- [ ] T019 [US1] `src/renderer/features/usage/UsageView.tsx`: mount the section per decision 7 (T013; depends on T018)

**Checkpoint**: US1 works with seeded rows; cost text is wired in US3.

## Phase 4: User Story 2 - By-day, by-model breakdown with a table alternative (P1)

**Goal**: minutes by day stacked by model with Local its own series, plus the same figures as a table. **Independent test**: query `voiceByDay`, render chart and table.

- [ ] T020 [US2] `src-tauri/src/usage/voice_queries.test.rs`: `voice_by_day` rows sorted by local day, Local its own series, the day boundary follows the `QueryCtx` offset including a half-hour zone (D9; FR-008, US2/AC1)
- [ ] T021 [US2] `src/renderer/features/usage/UsageVoiceSection.test.tsx`: `StackedBarChart` plus `SortableTable` list day, mode, provider, model, minutes, audio tokens, estimated cost with the same figures; the filter note reads that voice follows only the date range (US2/AC1-3)
- [ ] T022 [US2] `src-tauri/src/usage/voice_queries.rs` `voice_by_day` and the `usage.voiceByDay` handler in `src-tauri/src/ipc/usage_voice.rs` (T020; depends on T014, T015)
- [ ] T023 [US2] `src/renderer/features/usage/UsageVoiceSection.tsx`: chart, table and filter note (T021; depends on T018, T022)

## Phase 5: User Story 3 - Honest cost: estimate, never silent zero (P1)

**Goal**: unknown cost is "Unknown", mixed totals say so, every cost says "Est.", the source is cited. **Independent test**: seed a known, an unknown and a mixed set; render.

- [ ] T024 [US3] `src-tauri/src/usage/voice_queries.test.rs`: a model without a price row has `NULL` cost, and a mixed total reports `unknownCostCount` with `estCostUsd` summing known rows (FR-006, US3/AC2-3)
- [ ] T025 [US3] `src/renderer/features/usage/UsageVoiceSection.test.tsx`: unknown cost renders "Unknown"; a mixed total reads `est. $0.04 + unknown`; every cost label contains "Est." or "est."; the footnote has an `ExternalLink` to https://aistudio.google.com/docs/pricing and states the effective-date rule (US3/AC2-4)
- [ ] T026 [US3] `src-tauri/src/usage/voice_queries.rs`: `unknownCostCount` and known-only `estCostUsd` in the totals (T024; depends on T014)
- [ ] T027 [US3] `src/renderer/features/usage/UsageVoiceSection.tsx`: cost labels, "Unknown", mixed total and footnote (T025; depends on T023, T026)

## Phase 6: User Story 4 - Recording is complete and crash-safe (P1)

**Goal**: every Gemini Live session, Dictation request and Spoken reply, and the local equivalents, land in `voice_usage`. **Independent test**: recorder with `FakeClock` and fake metadata.

### Tests first

- [ ] T028 [P] [US4] `src-tauri/src/usage/voice_metadata.test.rs`: `parse_usage_metadata` on a fake Live `LiveUsageMetadata` (`promptTokensDetails`, `responseTokensDetails`, `thoughtsTokenCount`), on a `generateContent` shape (`candidatesTokensDetails`), and with missing details giving zeros (FR-005, D10)
- [ ] T029 [P] [US4] `src-tauri/src/usage/voice_recorder.test.rs`: `record` for Live, Dictation and Replies writes one row each; `start` then repeated `update` leaves one row with the last counts (D11); no `finish` then a simulated start-up close sets `error` and keeps the counts (D6); `finish(error)` keeps counts; local `record` writes tokens 0, cost 0, provider `local`; unknown model writes `NULL` cost with tokens kept (FR-004, FR-006, FR-007, US4/AC1-4)
- [ ] T030 [P] [US4] `src-tauri/src/voice/manager.test.rs` (or its existing co-located test file): local Dictation of a fixed fake-clock duration writes one `dictation`/`local` row with 0 tokens and cost 0 (FR-007)
- [ ] T031 [P] [US4] `src-tauri/src/voice/service_tts.test.rs` (or existing): a local Spoken reply writes one `replies`/`local` row (FR-007)

### Implementation

- [ ] T032 [P] [US4] `src-tauri/src/usage/voice_metadata.rs`: `parse_usage_metadata` per research.md mapping (T028)
- [ ] T033 [US4] `src-tauri/src/usage/voice_recorder.rs` and the `Msg::Voice` variant with its handling in `src-tauri/src/usage/service.rs` (310 lines; D14): `start`, `update`, `finish`, `record`, `Clock`, start-up close of unfinished rows (T029; depends on T003, T005)
- [ ] T034 [US4] Wire local Dictation in `src-tauri/src/voice/manager.rs` and local Spoken replies in `src-tauri/src/voice/service_tts.rs` through `record`, additive only and under the 600-line cap (T030, T031; depends on T033)
- [ ] T035 [US4] Conditional, FR-012 pair #2933 + #2932: if #2932 has merged before this PR, wire its Gemini Dictation and Spoken-reply paths through `record` with `parse_usage_metadata` in this PR with a test; if this PR merges first, #2932 wires its own paths. Never a stub or no-op
- [ ] T036 [US4] Conditional, FR-012 pair #2933 + #2504: if #2504 has merged before this PR, wire its Live path through `start`, `update` and `finish` in this PR with a test; if this PR merges first, #2504 wires its own path. Never a stub or no-op

## Phase 7: User Story 5 - Privacy (P1)

**Goal**: a row holds only counts, model, durations, mode, provider and end reason. **Independent test**: inspect the column set and a written row.

- [ ] T037 [P] [US5] `src-tauri/src/usage/voice_privacy.test.rs`: the `voice_usage` column set equals the allow-list in data-model.md exactly, and the serialised `voiceSummary` and `voiceByDay` responses contain no audio, transcript, voice ID or key field (FR-010, SC-003, US5/AC1; depends on T033, T022)
- [ ] T038 [P] [US5] `src-tauri/tests/csp_voice_usage.rs`: `tauri.conf.json` `connect-src` and the capability files are unchanged by this slice (SC-004, Constitution V, US5/AC2)

## Phase 8: Polish and cross-cutting

- [ ] T039 `pnpm ci:local` under the build-slot rules (includes `check:file-size` and `check:comment-density`), then a live check of the Usage page with seeded rows (empty, data, unknown cost) and screenshots (US1-US5)
- [ ] T040 Not verified: record the first real `usageMetadata` response from #2932 or #2504 and confirm field names, cumulative counts (D11) and price tier labels (research.md notes)
- [ ] T041 Update the `docs/PLAN.md` row for #2933 to Done and run `pnpm plan:html` to rebuild `docs/plan.html`

## Dependencies and execution order

- Phase 1 then Phase 2 blocks everything. T003 depends on T002's test existing; T005 on T004.
- US1 (T007-T019) is the MVP: it needs T006 (types), T014 (query) and the foundational migration. US2 and US3 extend US1's query file and section file, so their tasks run after US1's; their tests can be written in parallel with US4.
- US4 (T028-T036) needs T003 and T005 and is independent of US1-US3. T037 needs T033 and T022. T035 and T036 depend on which sibling PR merged first (FR-012).
- Within a story: tests, then query or recorder, then IPC, then renderer.

## Parallel example

After Phase 2: T007, T008, T009, T010, T011, T013 and T028-T031 touch different files and run together; T012 waits only on its own file.

## Implementation strategy

MVP first: Phase 1, Phase 2 and US1 deliver a visible Voice section from seeded rows. Then US2 and US3 on the same section, US4 in parallel on the Rust side, US5 tests last, then Phase 8.

## Acceptance-to-test map

US1: T007, T008, T012, T013. US2: T020, T021, T008. US3: T004, T024, T025. US4: T002, T028, T029, T030, T031, T035, T036. US5: T037, T038. File-size cap and why-only comments: `check:file-size`, `check:comment-density` in T039.
