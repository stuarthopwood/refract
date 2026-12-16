# Analysis: Voice usage (#2933)

Cross-artifact check of spec.md, plan.md, tasks.md, contracts and data-model.md (2026-12-16).

## Coverage

Every issue AC maps to tasks: migration (T301), one row per mode with fake clock (T303), Live upsert and error survival (T304), local zeros (T305), worked cost and unknown (T302, T306), Voice section order and states (T322-T325), pricing source and estimate label (T322, T324), row-shape privacy (T307). Every FR maps to at least one task. Decisions 1-13 map to spec FRs or tasks.

## Findings

| ID | Severity | Finding | Resolution |
|---|---|---|---|
| A1 | MEDIUM | `candidatesTokensDetails` spelling for generateContent not re-confirmed | Recorded as [INFERENCE] in research.md; T308 pins it and T332 verifies on a real response |
| A2 | MEDIUM | TTS price blocks have unlabelled tiers | Recorded as [INFERENCE]; T332 and T315 confirm; table uses the first block |
| A3 | MEDIUM | Cumulative vs delta metadata (D11) unverified | `update` replaces; recorded as Not verified |
| A4 | LOW | `schema.rs` may be file-size baselined | Plan allows `schema_voice.rs` |
| A5 | LOW | Exact range parameter names in `parse_filters` unconfirmed | IPC contract marks it [INFERENCE]; resolved when T317 is written |
| A6 | LOW | `plan.html` rebuild not in this docs PR | T333 |

No CRITICAL or HIGH findings. No contradictions between artifacts found.

## Constitution

Principle V passes (CSP unchanged, no key touched; T311). Testing HARD RULE V1 satisfied (tests first for every task). 600-line cap and why-only comments carried into plan and T331.
