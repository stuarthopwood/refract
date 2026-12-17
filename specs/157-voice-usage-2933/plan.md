# Implementation Plan: Voice usage (#2933)

**Branch**: `spec/2933-voice-usage` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)
**Input**: [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [quickstart.md](quickstart.md), [recorder contract](contracts/voice-usage-recorder.md), [IPC contract](contracts/voice-usage-ipc.md)

## Summary

Record every Gemini Live session, Dictation request and Spoken reply (and local equivalents as minutes) into a new `voice_usage` table through the existing `usage-ingest` writer thread, price it in Rust from a dated price table, and show it in a Voice section on the Usage page. The slice defines the recorder API that #2932 and #2504 call and wires the local paths itself; the Gemini and Live paths follow the pairwise merge-order rule (FR-012).

## Technical Context

**Language/Version**: Rust 2021 (Tauri v2, `src-tauri/`), TypeScript and React (`src/renderer`, `src/shared`).
**Primary Dependencies**: existing only (`rusqlite`, `serde`, `serde_json`); no new crate.
**Storage**: `usage.db`, schema version 7 to 8 (`usage/schema.rs`, 363 lines, unbaselined; D14).
**Testing**: Rust co-located `*.test.rs` with `FakeClock`; renderer vitest `*.test.ts(x)`; one Rust integration test for the CSP.
**Target Platform**: Windows desktop (Tauri v2).
**Project Type**: desktop-app (Rust back end plus React renderer).
**Performance Goals**: recording is fire-and-forget and never blocks the audio path; queries read through `open_reader` over a small table indexed on `started_at_ms`.
**Constraints**: Constitution Principle V (no CSP change, no key, no new capability); 600-line cap; why-only comments; renderer never computes usage or cost.
**Scale/Scope**: one row per voice session or request; tens per day.

Code map [VERIFIED 2026-12-16]: writer thread in `usage/service.rs` (310 lines); `MIGRATE_N_TO_N+1` consts and `schema.test.rs` fixtures; queries in `usage/queries.rs` (557) and `queries_summary.rs`; `Filters`, `QueryCtx`, `Filters::window` and `validate` in `queries.rs`; `parse_filters` in `ipc/usage.rs` (313); `UsageView.tsx`, `usage-store.ts`, `src/shared/ipc-usage.ts`; `voice/manager.rs` (552), `voice/service_tts.rs` (398).

## Constitution Check

*Gate: passed before Phase 0 research; re-checked after Phase 1 design (data model, contracts): still passes, no new finding.*

| Principle or rule | Status |
| --- | --- |
| I to IV (OMP engine, RPC wire, session lifecycle, evidence) | Not touched. No OMP launch, RPC or session code changes. |
| V Tauri security baseline | Pass. No new host, no CSP change, no key touched, no new capability; T038 asserts it. |
| Testing HARD RULE V1 | Pass. Every task has a co-located test written first (tasks.md). |
| No god files | Pass. New modules are separate files; `schema.rs` and `service.rs` stay under 600 and are unbaselined (D14). |
| Comments | Pass. Why-only. |
| Reusable UI components | Pass. Shared components only, plus one `detail` prop on `StatCard`. |

### Design checklist (UI features; items 1-6 are the gate)

- [x] 1. No button is added to the section; the pricing link is an `ExternalLink`.
- [x] 2. No icon-only control is added.
- [x] 3. No menu is added.
- [x] 4. The section uses `ScreenSection`; the screen header is the page's existing one.
- [x] 5. Spacing comes from the existing section and card components; no off-grid offsets.
- [x] 6. Semantic tokens only; the chart uses the existing `StackedBarChart` palette and the table carries the same figures.
- [x] 7. (Advisory.) Empty, data and unknown-cost states are specified (decisions 10, 11); no error state because reads fail like the rest of the page.
- [x] 8. (Advisory.) Not a form.

## Project Structure

### Documentation (this feature)

```text
specs/157-voice-usage-2933/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # voice-usage-recorder.md, voice-usage-ipc.md
├── checklists/requirements.md
├── tasks.md
└── analysis.md
```

### Source Code (repository root)

```text
src-tauri/src/usage/
  schema.rs               MIGRATE_7_TO_8, USER_VERSION 8
  voice_prices.rs         PriceRow table, estimate_cost
  voice_metadata.rs       parse_usage_metadata
  voice_recorder.rs       VoiceUsageRecorder, Clock, types
  voice_queries.rs        voice_summary, voice_by_day
  service.rs              Msg::Voice handling (additive)
  *.test.rs               one per new file
src-tauri/src/ipc/usage_voice.rs   usage.voiceSummary, usage.voiceByDay (registered in ipc/usage.rs)
src-tauri/src/voice/manager.rs, service_tts.rs   local record calls (additive)
src-tauri/tests/csp_voice_usage.rs

src/shared/ipc-usage.ts
src/renderer/state/usage-store.ts
src/renderer/features/usage/{UsageVoiceSection.tsx, format.ts, UsageView.tsx}
src/renderer/components/StatCard.tsx   optional detail prop
```

**Structure Decision**: two file-disjoint slices (Rust under `src-tauri/`, renderer under `src/`) build against the IPC contract and join in Phase 8.

## Design

1. **Schema**: `MIGRATE_7_TO_8` creates `voice_usage` and `voice_usage_started`; `USER_VERSION = 8`.
2. **Prices**: `voice_prices.rs` holds the table and `estimate_cost`, citing the pricing URL (D2, D8).
3. **Recorder**: `voice_recorder.rs` per the contract; one `Msg::Voice(VoiceUsageOp)` in `service.rs`; the worker applies `Start`, `Update`, `Finish` and `Record` with SQL upserts. Rows start with end reason `error`, so an unfinished row is already closed at start-up (D6). Row ids come back over a reply channel (research D4).
4. **Queries**: `voice_queries.rs` returns the summary and by-day rows over `Filters::window`, with the local-day expression of D9.
5. **IPC**: `usage.voiceSummary` and `usage.voiceByDay` read only `range`, `from`, `to` (D12).
6. **Local wiring**: `manager.rs` records Dictation and `service_tts.rs` Spoken replies through `record`, additive edits only (T034). Gemini and Live wiring follows FR-012 (T035, T036).
7. **Renderer**: types, store slice, `formatMinutes`, `StatCard` `detail`, `UsageVoiceSection.tsx` mounted after the token mix chart and before the frustration card, also in the empty branches.

## Complexity Tracking

No violations. Nothing to justify.
