# Feature Specification: Usage: Voice section for Live, Dictation and Spoken replies (#2933)

**Feature Branch**: `spec/2933-voice-usage`
**Created**: 2026-12-16
**Status**: Draft (clarified; see [Clarifications](#clarifications))
**Input**: Issue #2933 (grilled 2026-12-15, with the `Decided (Skippy, delegated by Stuart 2026-12-16)` comment), epic #2505, [ADR 0028](../../docs/adr/0028-gemini-is-a-cloud-voice-provider-with-the-key-held-in-rust.md). Builds on [spec 155](../155-gemini-voice-provider-2931/spec.md) (Gemini foundation, done). Feeds from #2932 (Dictation and Spoken replies on Gemini) and #2504 (Live).
Tags: **[VERIFIED]** read in this worktree (`origin/main` at spec time); **[INFERENCE]** reasoned, not run; **[DECIDED]** a decision recorded in Clarifications.

## Summary

Show what voice costs. Rust records every Gemini Live session, Dictation request and Spoken reply (and the local equivalents, as minutes only) into a new `voice_usage` table in `usage.db`. The Usage page gains a Voice section: Live, Dictation, Spoken replies, each with minutes, audio tokens and estimated cost, plus a by-day, by-model breakdown for the page's date range. The renderer never computes usage or cost. This slice defines the recorder interface that #2932 and #2504 call, and wires only the local paths itself.

## User scenarios and testing

### US1 - See voice minutes, tokens and estimated cost (P1)

The user opens Usage and sees a Voice section with three cards in the order Live, Dictation, Spoken replies.

**Independent test**: seed `voice_usage` rows through the recorder with a fake clock; query through the IPC functions; render the section from the result.

1. Given rows in range for all three modes, Then each card shows minutes, audio tokens and "Est." cost, with Gemini and local minutes in its `detail` line.
2. Given a mode with no rows in range, Then its card shows `0 min` and "No use in this range".
3. Given no voice rows at all in range, Then the section shows the empty state (decision 11) and still renders when the rest of the page is in an empty branch.
4. Given the page range changes, Then the section re-queries and the existing polite live region announces it; no second live region exists.

### US2 - By-day, by-model breakdown with a table alternative (P1)

1. Given rows on several days and models, Then a stacked bar chart shows minutes by day, stacked by model, with Local its own series.
2. Then a `SortableTable` lists day, mode, provider, model, minutes, audio tokens, estimated cost, and carries the same figures as the chart.
3. Given the agent model, project or reasoning filter is set, Then voice is unaffected and a note says voice follows only the date range.

### US3 - Honest cost: estimate, never silent zero (P1)

1. Given a model with a price-table row for the date of use, Then cost equals the worked example in [research.md](research.md) to within 1e-9 USD.
2. Given an unknown model, Then tokens and minutes show and cost is `NULL` and renders "Unknown", never 0.
3. Given a total that mixes known and unknown rows, Then it reads `Est. $0.04 + unknown`.
4. Every cost label says "Est."; a footnote with `ExternalLink` names the pricing source (https://aistudio.google.com/docs/pricing) and the effective-date rule.
5. Given a use before and after 2027-01-01 of a model with a price change, Then each is priced with the rate in force on its own date.

### US4 - Recording is complete and crash-safe (P1)

1. Given a Live session, When usage metadata arrives repeatedly, Then one row is updated (upsert by row id) and holds the last reported counts.
2. Given a Live session that ends in an error or never calls `finish`, Then the row survives with the last reported usage and an `error` end reason (or `error` set at next start-up for an unfinished row; see D6).
3. Given a Dictation request or Spoken reply on Gemini, Then exactly one row is written via `record`.
4. Given local Dictation or local Spoken replies, Then one row is written with provider `local`, the audio seconds, all token counts 0 and cost 0.
5. Given the database is at version 7 with data, When the app opens it, Then `voice_usage` exists and every old table and row is unchanged.

### US5 - Privacy (P1)

1. Given any recorded row, Then it holds only counts, model name, durations, mode, provider and end reason; no audio, transcript, voice ID or key (a test inspects the column set and a written row).
2. Then the CSP and capability files are unchanged and no key is touched.

## Functional requirements

- **FR-001** `voice_usage` is created by migration 7 to 8 in `usage/schema.rs` (`USER_VERSION` 8), chained like the existing `MIGRATE_N_TO_N+1` consts, with no data loss.
- **FR-002** Columns: row id, `started_at_ms`, `mode` (`live`, `dictation`, `replies`), `provider` (`gemini`, `local`), `model`, `audio_seconds`, `input_audio_tokens`, `output_audio_tokens`, `input_text_tokens`, `output_text_tokens`, `est_cost_usd` (nullable), `price_date` (nullable), `end_reason` (`normal`, `idle_close`, `limit`, `error`). Detail: [data-model.md](data-model.md).
- **FR-003** All writes go through the existing `usage-ingest` writer thread in `usage/service.rs` via a new message type; no second connection writes.
- **FR-004** `usage/voice_recorder.rs` exposes `start`, `update`, `finish` and `record` ([contracts/voice-usage-recorder.md](contracts/voice-usage-recorder.md)). It takes typed counts and an injected `Clock`.
- **FR-005** A tested helper parses Gemini `usageMetadata` (Live `LiveUsageMetadata` and `generateContent` `usageMetadata`) with per-modality details into typed counts. It is called by #2932 and #2504.
- **FR-006** Cost is computed in Rust from a price table keyed by model and effective date. Unknown model, or a date before the first effective row, gives `NULL`.
- **FR-007** Local Dictation (`voice/manager.rs`) and local Spoken replies (`voice/service_tts.rs`) call `record` with provider `local`, tokens 0 and cost 0. Gemini and Live call sites belong to #2932 and #2504.
- **FR-008** Query functions beside `usage/queries.rs`, exposed through `ipc/usage.rs` as `usage.voice*` ([contracts/voice-usage-ipc.md](contracts/voice-usage-ipc.md)), filter only by date range.
- **FR-009** `UsageVoiceSection.tsx` renders per decisions 7-12, built from shared components (`ScreenSection`, `StatCard` with a new optional `detail` prop, `StackedBarChart`, `SortableTable`, `ExternalLink`). `format.ts` gains `formatMinutes`.
- **FR-010** Privacy: FR-002's columns are the whole row shape (US5).
- **FR-011** New source files stay at or under 600 lines; comments are why-only.
- **FR-012** Sibling-lane wiring is pairwise, never stubbed. Dictation and Spoken replies on Gemini (pair #2933 + #2932): whichever of the two merges second wires the `voice_recorder` calls for #2932's path. Live (pair #2933 + #2504): whichever of the two merges second wires the calls for #2504's path. #2932 and #2504 never wire each other's paths. If #2933 merges before both, each wires its own path; if #2933 merges after one, #2933 wires that one's path in its PR. Nobody stubs or no-ops the call.

## Success criteria

- **SC-001** The migration test opens a seeded version 7 database and finds every old row and the new table.
- **SC-002** Every price row has a worked-example test; an unknown model yields `NULL` cost and "Unknown".
- **SC-003** The written row shape matches the allow-list column set exactly.
- **SC-004** `src-tauri/tauri.conf.json` `connect-src` and the capability files are unchanged by this slice.

## Constitution check (Principle V, Tauri security baseline)

The page fetches nothing remote; all data comes over existing IPC. The CSP is unchanged and no Gemini host is added. This slice reads and writes no API key; prices and counts only. The pricing link is an `ExternalLink` that opens in the system browser.

## Shared files with sibling lanes

#2932 and #2504 also touch `settings.rs` known-keys, `store/voice.rs`, `ipc/voice.rs` and `src/shared/model.ts`. This slice changes those only additively and does not touch `src/shared/model.ts` (at its 600-line cap on #2932); new shared types go in `src/shared/ipc-usage.ts`, or `src/shared/voiceUsage.ts` if that file would pass the cap (see tasks.md "Shared files").

Merge-order coordination is FR-012 and [contracts/voice-usage-recorder.md](contracts/voice-usage-recorder.md) "Merge-order rule"; it is posted on #2932 and #2504 and carried by tasks T035 and T036.

## Clarifications

### Session 2026-12-15 (Stuart, grill-with-docs; all resolved)

1. The Usage page gets a Voice section: Live first, then Dictation, then Spoken replies, showing minutes, audio tokens and estimated cost by day and model.
2. Rust records each cloud voice session or request from Gemini's usage metadata into a new `usage.db` table; the renderer never computes usage.
3. Local voice is recorded as minutes only, cost 0, no tokens.
4. Estimated cost uses Google's published per-token and per-second prices, cited on the page and in code (https://aistudio.google.com/docs/pricing), labelled an estimate.
5. Milestone v1, p0, depends on #2931; parallel with #2932 and #2504, which feed it.

### Session 2026-12-16 (Decided, Skippy, delegated by Stuart 2026-12-16)

1. Route: specify route into `specs/157-voice-usage-2933/` (no triage comment with a pickup plan, no spec owns voice usage data).
2. `voice_usage` comes from migration 7 to 8; unknown cost is `NULL`, never 0.
3. All writes go through the `usage-ingest` writer thread with a new message type; `voice_recorder.rs` exposes `start` (returns a row id), `update`, `finish` and one-shot `record`; an upsert by row id keeps a crashed Live session's last usage.
4. The recorder takes typed counts; a tested helper parses `usageMetadata` including per-modality details; real-response verification stays Not verified (no key).
5. This issue wires local Dictation (`voice/manager.rs`) and local Spoken replies (`voice/service_tts.rs`) as minutes, 0 tokens, cost 0; Gemini call sites belong to #2932 and #2504; shared voice files change only additively.
6. Prices sit in a Rust table keyed by model and effective date; promotional rates run through 2026-12-31 and the 2027-01-01 rates are separate rows.
7. A `ScreenSection` "Voice" sits after the token mix chart and before the frustration card, also under the page's empty branches; file `src/renderer/features/usage/UsageVoiceSection.tsx`.
8. Three `StatCard`s (Live, Dictation, Spoken replies): value minutes, caption audio tokens and estimated cost, new optional `detail` prop with Gemini and local minutes.
9. `StackedBarChart` of minutes by day stacked by model, Local its own series, with a `SortableTable` alternative; voice follows only the date range, and a note says so.
10. Unknown cost shows "Unknown"; mixed total `Est. $0.04 + unknown`; every cost label says "Est."; footnote with `ExternalLink`.
11. Section empty state: "No voice usage in this range. It appears here after you use Live, Dictation or Spoken replies." A mode with no use shows `0 min` and "No use in this range". A used local-only mode card shows no caption, and a failure of either the voice summary or the by-day query shows "Voice usage could not be loaded." in the Voice section and does not raise the page-level banner.
12. The section uses the page's existing polite live region (no second one); the table is the chart's text alternative; units are text in `tabular-nums`; `format.ts` gains `formatMinutes`.
13. Rows hold only counts, model names, durations, mode, provider and end reason; the CSP is unchanged.

### Session 2026-12-16 (clarify pass, Decided, Skippy, delegated by Stuart 2026-12-16)

- **D6** An unfinished Live row (app killed, no `finish`) is closed at the next start-up with end reason `error`, keeping its last reported counts. Chosen: the recommended option, because `update` already persisted the usage and no row should stay open forever.
- **D7** `audio_seconds` is wall-clock session or request audio time measured by the caller's injected `Clock` (Live: session open to close; Dictation: recording length; Spoken replies: synthesized audio length). Minutes are `audio_seconds / 60`.
- **D8** `est_cost_usd` is computed once at write time (on `update`, `finish` and `record`) and stored with `price_date` (the effective-date row used), so a later price-table change never rewrites history.
- **D9** Day grouping uses the user's local date, as the page's by-day charts do. [VERIFIED 2026-12-16: `day_bucket` in `usage/queries.rs` is `((hour + off) / 86400000) * 86400000 - off` over the rollup `hour` column, with `off = QueryCtx::offset_ms()` (`tz_offset_minutes` clamped, east of UTC). `voice_usage` has `started_at_ms`, not `hour`, so `voice_queries.rs` applies the same expression to `started_at_ms` and reuses `QueryCtx`; it does not call `day_bucket`.]
- **D10** Thought tokens and tool-use tokens are not stored separately; Live thought tokens count as output text tokens for pricing (Google bills thinking tokens at the output price). Source: pricing page "Output price (including thinking tokens)".
- **D11** Usage metadata reports cumulative counts per session; `update` replaces, never adds. [INFERENCE: cumulative per the `LiveUsageMetadata` description; not checked against a real response.]
- **D12** The date range arrives as the existing `UsageFilters` object: `range` (one of `RANGES`: `today`, `7d`, `14d`, `30d`, `mtd`, `ytd`, `all`, `custom`), `from` and `to` (ms epoch, custom only), parsed by `parse_filters` in `ipc/usage.rs` and resolved by `Filters::window(&QueryCtx)`. [VERIFIED 2026-12-16 in `src-tauri/src/usage/queries.rs` and `src-tauri/src/ipc/usage.rs`.] Voice reads only those three fields and `validate`s them; `project`, `model`, `reasoning`, `agentType`, `sessionDir` and `sessionFile` are ignored. Chosen: the recommended option, because it reuses one validated parser.
- **D13** Pairwise sibling wiring is FR-012. Chosen: the Manager's 2026-12-16 decision, because it leaves no unwired path whichever lane merges first.
- **D14** File size: `usage/schema.rs` is 363 lines and `usage/service.rs` 310 as of 2026-12-16; neither appears in `scripts/file-size-baseline.json`, so migration 7 to 8 goes in `schema.rs` and no `schema_voice.rs` is needed. `voice/manager.rs` (552) and `voice/service_tts.rs` (398) are also unbaselined; manager.rs has 48 lines of room, so the local wiring there stays under about 15 added lines and any logic goes in `usage/voice_recorder.rs`.

## Not verified

Real `usageMetadata` responses from Live, Dictation and TTS (no API key exists). The field names come from Google's reference only ([research.md](research.md)).
