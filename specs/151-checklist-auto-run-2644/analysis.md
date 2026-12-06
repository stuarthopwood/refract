# Analysis: Checklist auto-run (#2644)

Read-only consistency pass over spec.md, plan.md, research.md, data-model.md, contracts/checklist-auto-run-v1.md, quickstart.md and tasks.md, run 2026-12-06 (Skippy, delegated by Stuart, unattended). Tags: **[VERIFIED]** checked in these files; **[GAP]** open and owned by a task.

## Result

No Critical or High findings. One Medium finding was fixed in this PR; the rest are accepted gaps with an owning task.

## Coverage

- **[VERIFIED]** Every FR (001-020) and SC (001-006) appears in the tasks.md Coverage table with at least one task; every task cites at least one FR or SC.
- **[VERIFIED]** Every acceptance scenario of User Stories 1 to 4 maps to a lane R scenario test (T021); User Story 5 maps to T007, T022 (Rust) and T031, T035 (renderer).
- **[VERIFIED]** Lanes R and U touch disjoint files; the only shared interface is the contract and data-model files. Cargo runs in lane R and the join only, one job at a time.

## Findings

| # | Severity | Finding | Resolution |
|---|---|---|---|
| A1 | Medium | spec FR-012 spelled the trigger `run-now`; the contract, data model and tasks use `runNow` | Fixed: FR-012 now says `runNow` |
| A2 | Low | `checklist.test.ts` pins `model.rs` constants as text, so lane U's test is red until lane R merges | Accepted; T030 says so and T040 re-checks at the join |
| A3 | Low | Plan R5 (a Session with no agent object since launch) is a decision, not a measurement | Decided in T015: Missed with reason `agent-not-running`, Run now disabled with a reason |
| A4 | Low | Behaviour of a steer into a turn that waits on subagents is unproven in omp | **[GAP]** owned by T041; a hold by omp becomes a new lane R task, not a retry loop |
| A5 | Low | `SHAKE_PROMPT_WAIT_MS` may exceed the 5 s budget with the other waits | **[GAP]** owned by T014, which reads the value and bypasses the wait if over 3 s |
| A6 | Low | Where Rust fills `MessageSource` for a checklist turn is unread | **[GAP]** owned by T022 |

## Constitution

No violation found (plan.md Constitution Check): the turn is an ordinary prompt over the existing RPC path, no new capability or window, one new IPC command behind the existing registration.
