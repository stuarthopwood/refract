# Implementation plan: Voice usage (#2933)

**Spec**: [spec.md](spec.md). **Research**: [research.md](research.md). **Data**: [data-model.md](data-model.md). **Contracts**: [recorder](contracts/voice-usage-recorder.md), [IPC](contracts/voice-usage-ipc.md).

## Technical context

Rust (Tauri v2) writer thread `usage-ingest` in `usage/service.rs`; schema chain in `usage/schema.rs` (`USER_VERSION` 7, `MIGRATE_N_TO_N+1`, tests in `schema.test.rs` with `AS_VERSION_4`/`AS_VERSION_5` fixtures); queries in `queries.rs`/`queries_summary.rs`; IPC in `ipc/usage.rs`. React renderer: `UsageView.tsx` (live region near line 77), `usage-store.ts`, shared types `src/shared/ipc-usage.ts`. Local voice: `voice/manager.rs`, `voice/service_tts.rs`. [VERIFIED by scout and the issue's code map.]

## Constitution check

- Principle V (Tauri security baseline): passes. No new host, no CSP change, no key touched, no new capability. Test T-CSP asserts it.
- Testing HARD RULE V1: co-located unit tests per task, written first.
- 600-line cap: new modules `voice_recorder.rs`, `voice_prices.rs`, `voice_usage_usage.rs` (queries) stay separate files; `schema.rs` growth checked against the file-size baseline (it may shrink, never grow if baselined: put the migration SQL in a new `schema_voice.rs` if `schema.rs` is baselined).
- Comments: why-only.
- Reusable UI components: only existing shared components plus one `detail` prop on `StatCard`.

## Design

1. **Schema**: `MIGRATE_7_TO_8` creates `voice_usage` and its index; `USER_VERSION = 8`.
2. **Prices**: `voice_prices.rs` holds the table and `estimate_cost(model, date, counts) -> Option<f64>`, citing the pricing URL.
3. **Recorder**: `voice_recorder.rs` as in the contract; one `Msg::Voice(VoiceUsageOp)` variant in `service.rs`; the worker applies `Start`, `Update`, `Finish` and `Record` with SQL upserts. At start-up the worker closes unfinished rows (D6) by setting nothing more than the end reason, because the row defaults to `error`.
4. **Queries**: `voice_usage_queries.rs` returns `voiceSummary` and `voiceByDay` for a date range.
5. **IPC**: register `usage.voiceSummary` and `usage.voiceByDay`.
6. **Local wiring**: `voice/manager.rs` records Dictation (recording length, local model label) and `voice/service_tts.rs` records Spoken replies (synthesized audio seconds) through `record`, with additive edits only.
7. **Renderer**: types, store slice, `formatMinutes`, `StatCard` `detail` prop, `UsageVoiceSection.tsx` mounted in `UsageView.tsx` after the token mix chart and before the frustration card, also in the empty branches.

## Parallelism

Slice R (Rust) and Slice U (renderer) touch disjoint files and build against the IPC contract. Join in the last phase.

## Complexity tracking

None.
