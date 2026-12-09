# Analysis: Automatic handoff when it is safe (#2670)

Cross-checked [spec.md](./spec.md), [plan.md](./plan.md) and [tasks.md](./tasks.md) on 2026-12-08.

## Coverage

Every FR and SC maps to at least one task: FR-001/018 R02; FR-002/003 R01, R08, R10; FR-004/005/016 R06, R07; FR-006 R09, R10; FR-007 R03; FR-008/009 R05; FR-010 R10; FR-011 R11; FR-012 R12, U05; FR-013 U03, U04; FR-014 U01, U02; FR-015 R07; FR-017 the RED tasks. SC-001 R05, J02; SC-002 R03; SC-003 R08, U03; SC-004 R08; SC-005 R06; SC-006 R09; SC-007 R11, U03; SC-008 J02. Each GREEN task has a RED task before it. Constitution V: no capability, CSP or dependency change.

## Fixed in the artifacts

| ID | Severity | Finding | Fix |
|---|---|---|---|
| A1 | HIGH | FR-016 required a check no input can fail ("called by another Session"); the tool has no Session argument. | FR-016 now states the tool takes no Session argument and acts on the calling agent only; plan Security matches. |
| A2 | HIGH | The auto-handoff state lived "in the token guard state" in the spec and in a new module in the plan. | Spec Key Entities now names `session::auto_handoff::State`. |
| A3 | MEDIUM | FR-014 pointed at task T-U01 but the setting row is built in U02. | Corrected to T-U02. |
| A4 | LOW | Clarification 10 was ambiguous about the chip. | Reworded. |

## Remaining findings

| ID | Severity | Finding | Owner |
|---|---|---|---|
| A5 | MEDIUM | Background jobs: Refract tracks only detached subagents (`subagents.rs:84`); no bash-job registry was found. AC "no job left running" may need an omp RPC. | R03 probes omp; fallback writes the limit into Assumptions. |
| A6 | MEDIUM | `set_host_tools` mid-session re-send (FR-015) is unproven against omp. | R07; FR-004's refusal covers a stale tool either way. |
| A7 | MEDIUM | The live check needs a low-threshold seam in test builds; none exists. | J01/J02 choose it (env override read only under `cfg(test)`/debug fake omp). |
| A8 | LOW | Goal and Away mode carry-over is believed free (state lives in `AgentState`) but unproven. | R05. |
| A9 | LOW | `agent/mod.rs` is near the 600-line cap; only one field is added. | R04. |
| A10 | LOW | The name of the shared switch component (`SettingSwitchRow`) and the IPC name `settings.setAutoHandoff` follow neighbouring patterns and are unconfirmed. | U02, R02. |
| A11 | LOW | Per-spec FR/SC/R/U/J IDs are local, like spec 153; no global range exists to collide with. | none |

No CRITICAL findings.

## Resolved by Director rulings (2026-12-08)

A5 (background jobs: R03 probe order and stop condition), A6 (tool registered at Conversation start, no mid-session re-send; R13 tests both toggle cases) and A7 (`REFRACT_TEST_AUTO_HANDOFF_CALLS` under `cfg(debug_assertions)`; R14 and U07 test it) are resolved. See spec Clarifications 11-13 and plan "Director rulings".
