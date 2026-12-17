# Analysis: Voice usage (#2933)

Read-only cross-artifact check of spec.md, plan.md, tasks.md, research.md, data-model.md, quickstart.md and contracts, run per `speckit.analyze`. The first version was written with PR #2956. This conformance pass ran on 2026-12-16 after PR #2956 merged, and it also ran `speckit.clarify`, `speckit.plan` and `speckit.tasks` against the spec (changes: spec.md Clarifications session, plan.md Constitution Check and design checklist, quickstart.md, tasks.md renumbered T001-T041 in execution order by user story).

## Coverage summary

| Requirement | Has task | Task IDs |
|---|---|---|
| FR-001 migration 7 to 8 | yes | T002, T003 |
| FR-002 row shape | yes | T003, T037 |
| FR-003 recorder API | yes | T029, T033 |
| FR-004 one row per request or session, Live upsert | yes | T029, T033 |
| FR-005 usage metadata parsing | yes | T028, T032 |
| FR-006 cost estimate and unknown | yes | T004, T005, T024, T026 |
| FR-007 local minutes, zero tokens and cost | yes | T029, T030, T031, T034 |
| FR-008 queries and IPC take only the date range | yes | T007, T008, T014, T015, T020, T022 |
| FR-009 Voice section order, states, labels | yes | T012, T013, T018, T019, T021, T023, T025, T027 |
| FR-010 privacy | yes | T003, T037 |
| FR-011 file size, why-only comments | yes | T039 (`check:file-size`, `check:comment-density`) |
| FR-012 pairwise sibling wiring | yes | T035, T036 |

Acceptance criteria US1 to US5 map to tasks in the tasks.md "Acceptance-to-test map". Of 12 requirements, 12 have at least one task (100%). Every task maps to a requirement or story. Decisions D1-D14 map to FRs or tasks.

## Findings

| ID | Severity | Category | Finding | Resolution |
|---|---|---|---|---|
| A1 | MEDIUM | Underspecification | `candidatesTokensDetails` spelling for generateContent not re-confirmed | [INFERENCE] in research.md; T028 pins it, T040 verifies on a real response |
| A2 | MEDIUM | Underspecification | TTS price blocks have unlabelled tiers | [INFERENCE]; table uses the first block; T040 confirms |
| A3 | MEDIUM | Underspecification | Cumulative vs delta metadata (D11) unverified | `update` replaces; recorded as Not verified; T040 |
| A4 | LOW | Inconsistency | Original tasks.md used slice-prefixed IDs T301-T333 | Renumbered T001-T041 in execution order, grouped by story per `speckit.tasks`; all cross-references updated |
| A5 | LOW | Underspecification | plan.md lacked a Constitution Check table, design checklist and structure per the plan command | Added in this pass; gate passes before and after design |
| A6 | LOW | Coverage | FR-012 pairwise rule had no task | T035 and T036 added as conditional wiring tasks |
| A7 | LOW | Deferred | `plan.html` rebuild | T041 at implementation time |

Resolved in this pass by reading code on 2026-12-16 (originally [INFERENCE]):

- `parse_filters` (`src-tauri/src/ipc/usage.rs`) fills `Filters` (`queries.rs`): `range`, `from`, `to`, `project`, `model`, `reasoning`, `agentType`, `sessionDir`, `sessionFile`. Voice reads `range`, `from`, `to` (D12).
- Local-day bucketing: `day_bucket` in `queries.rs` is `((hour + off) / 86400000) * 86400000 - off` over the rollup `hour` column. `voice_usage` has `started_at_ms`, so the same expression applies to that column with `QueryCtx::offset_ms()` (D9).
- File sizes: `schema.rs` 363 lines, `service.rs` 310, `voice/manager.rs` 552, `voice/service_tts.rs` 398; none is in `scripts/file-size-baseline.json`, so no `schema_voice.rs` is needed (D14).

Still open (carried to T040): real `usageMetadata` field names, cumulative counts, price tier labels.

## Constitution alignment

Principle V passes (CSP unchanged, no key touched; T038). Testing HARD RULE V1 satisfied (tests first for every story). 600-line cap and why-only comments are carried into plan.md and T039. No violation.

## Metrics

- Requirements: 12. Tasks: 41. Coverage: 100%.
- Ambiguity markers: 0 unresolved placeholders; 3 open [INFERENCE] items, all with a verification task.
- Duplicate or conflicting requirements: 0.

## Final counts

CRITICAL 0, HIGH 0, MEDIUM 3, LOW 4. No contradictions between artifacts found.

## Next actions

No blocker for `/speckit.implement`. Run T001 to T006 first, then the US1 slice.
