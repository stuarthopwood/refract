# Analysis: spec 153 (#2510)

Read-only consistency pass over spec.md, plan.md, tasks.md and the contract, run after `/speckit.tasks`. Findings below were fixed in the docs unless marked open.

## Coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | R02, U01 |
| FR-003, FR-013 | U02, U07 |
| FR-004 | U04, U05, U08, R10 |
| FR-005, FR-015 | R01, U03 |
| FR-006 to FR-008 | R03 |
| FR-009 | R03 (`find_listed` untouched), R05 |
| FR-010 | R07, R08 |
| FR-011 | R03, R04 |
| FR-012 | R06, U06 |
| FR-014 | every task carries its tests; R11, U09 gates |
| SC-001 to SC-007 | U08, R02/U01, R03, R05, R07, U07, J03 |

All 15 FRs and 7 SCs map to at least one task. 11 Rust tasks (R01-R11), 9 renderer tasks (U01-U09), 5 join tasks (J01-J05).

## Findings

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | HIGH | FR-011 and US3 said a reply needs the switch on (decision 7), but under variant A (current reach unchanged) the Personal Agent's own sends are not gated by the switch, so the text contradicted the design. | FR-011 now states both variants explicitly; OQ-1 carries the question to Stuart. Fixed. |
| 2 | MEDIUM | Decision 7 ("cannot list or message other Project Sessions") conflicts with shipped, tested behaviour and ADR 0021 context. Cannot be settled from the decisions. | Recorded as **OQ-1**, spec default variant A, variant B priced in plan.md (R03b). **Open**, reported to Main. |
| 3 | MEDIUM | The spec asserted OS notifications already show the Session name; `events.rs` was not read in this docs run. | Tagged INFERENCE; R10 reads it and adds a pinning test. Fixed. |
| 4 | MEDIUM | Decision 3's rules line says "may message you", false when the switch is off. | Clarification 4: the sentence is dropped when off at launch; Project lines omitted. Contract table added. Fixed. |
| 5 | MEDIUM | A shared `refract-rules.md` cannot hold per-Session-kind text; two concurrent Sessions would overwrite it. | Plan and FR-010 require per-kind files; R07 tests it. Fixed. |
| 6 | MEDIUM | Parity gate: a new IPC constant in lane U without its Rust handler fails the gate on its own layer. | Tasks: R owns both halves of every wire; R01 lands first; U03 depends on it. Fixed. |
| 7 | LOW | `MessageInput.tsx` is baselined and must not grow. | U05 puts new logic in a helper file. Fixed. |
| 8 | LOW | Exact list-row `project` value and ordering of the Personal row are not read. | Marked GAP in contract; R03 settles it against the row builder. Accepted. |
| 9 | LOW | Name enters rules text and the envelope `from` attribute. | Validation rejects control characters; R04 tests `"`, `<`, `&`. Fixed. |

No CRITICAL finding. Constitution gate (3.1.0): no violation.

## Terminology

`CONTEXT.md` already defines the **Personal Agent** with its display name and "Personal Agent stays the role term (#2510)". This PR adds the matching **Agent name** entry and an ADR 0021 addendum for the reply path; `docs/PLAN.md` notes spec 153.
