# Analysis: Curated OMP settings plumbing and feature toggles (#691)

Read-only consistency check of spec.md, plan.md and tasks.md (2026-12-02), against this worktree (`origin/main` 2026-12-02).

| Check | Result |
|---|---|
| Every FR (001 to 012) has a task | Yes, see the Coverage table in tasks.md |
| Every SC (001 to 005) has a task | Yes (T013, T016, T017, T018) |
| Files named exist | Verified by reading: `omp/config.rs`, `config_tests.rs`, `token_guard/values.rs`, `token_guard/triggers.rs`, `ipc/token_guard.rs`, `ipc/mod.rs`, `shared/ipc.ts`, `shared/tokenGuard.ts`, `scripts/check-parity.mjs`, `tauri-bridge/index.ts`, `state/view-store.ts`, `token-guard-store.ts`, `features/settings/{SettingsScreen,SettingsNav,AdvancedSection}.tsx`, `advanced/AdvancedRow.tsx`. New files are marked "new" |
| Package scripts named exist | Yes: `typecheck`, `test`, `check:parity`, `check:file-size`, `check:ui-text`, `ci:local`, `worktrees:reap` (`package.json:11-46`) |
| Disjoint file ownership | Yes. Only `AgentSection.tsx` is touched by two groups (C creates, D passes the catalogue), sequenced; `catalogue.rs` (A creates, D adds entries), sequenced |
| Group size (about 60 requests) | P and B small; A is the largest (five tasks, one scoped cargo run); C three renderer files plus tests; D and E depend on probe output |

## Findings and fixes

1. **Fixed.** The decided comment says the dotted-key regex item is done; spec FR-012 only renames the test, and T006 does so without changing the body (`config_tests.rs:10-20`).
2. **Fixed.** T002 originally implied the real key list; the list depends on the probe, so T002 ships the mechanism with one test entry and T014 adds real entries.
3. **Fixed.** T015 originally asserted a TS/Rust key parity, which is wiring; it now pins `appliesNow` to the probe finding only.
4. **Unverified (INFERENCE).** `check-parity.mjs` fails when a channel has only one side; T009's check runs at the top of the stack and the group worker must confirm. If it passes with one side, nothing breaks.
5. **Unverified (INFERENCE).** `AdvisorModelRow`'s file name for the #475 adornment; #475's own plan must read it.
6. **Risk, accepted.** Candidate keys are chosen before the probe; the probe may drop most of them, which makes D small but does not change A, B, C.
7. No contradiction between the three documents.
