# Tasks: Automatic handoff when it is safe (#2670)

**Input**: [spec.md](./spec.md), [plan.md](./plan.md). Task IDs `R`, `U`, `J` are local to this spec (like spec 153).

Rules for every task: tests are required on `main` (AGENTS.md "Testing"): each RED task is written and seen failing before its GREEN task; comments say why only; files stay under 600 lines (`check:file-size`); every UI element comes from `src/renderer/components/`; no dependency, CSP or capability change; one cargo job at a time on the shared cache; the live check follows `skill://refract-tauri-live-check-isolation` and the scratch rules (`%TEMP%\scratch\2670-*`).

## Slices

| Slice | Tasks | Owns (file-disjoint) | Needs cargo | Starts when |
|---|---|---|---|---|
| **R** Rust | R01-R12 | `src-tauri/src/session/auto_handoff*.rs` (new), `session/token_guard.rs`, `session/agent/handoff.rs`, `handoff_queue.rs`, `agent/mod.rs` (one field), `agent_tools/{mod,router_native,overlay}.rs`, `agent_tools/handoff_tool*.rs` (new), `omp/token_guard/counter.rs`, `store/settings.rs`, `store/auto_handoff.rs` (new), `ipc/*` registration, `events.rs` | yes | now |
| **U** Renderer | U01-U06 | `src/renderer/features/settings/*`, `src/renderer/features/chat/{LongConversation,composerBanners,ComposerBannerSlot}*`, `src/renderer/state/token-guard*`, `src/shared/{model,ipc}.ts` | no | after R02 fixes the contract (names are fixed in plan.md, so U may start with fakes) |
| **J** Join | J01-J05 | `scripts/verify-tauri-2670.mjs`, `scripts/verify-tauri-fake-omp.mjs`, `docs/PLAN.md`, `CONTEXT.md` | yes | R and U done |

Shared contract: the table in plan.md "Contracts". `src/shared/ipc.ts` and `src/shared/model.ts` are edited by U only, and R02 supplies the Rust twin; no other file is shared.

## Phase R: Rust backend

- [ ] R01 [RED] `omp/token_guard/counter.test.rs`, `session/auto_handoff.test.rs`: constants `AUTO_HANDOFF_CALLS = 500` and `AUTO_HANDOFF_GRACE = 100` equal the values read from `src/shared/tokenGuard.ts:57-59`; the pure decision `next_step(state, calls, setting)` returns `Notify` once at 500, `Wait` until 599, `Force` at 600 only after a notice, `Idle` with the setting off. (FR-002, FR-003, FR-006, SC-003, SC-004)
- [ ] R02 [RED then GREEN] `store/auto_handoff.rs` + `settings.rs` field + IPC `settings.setAutoHandoff` + `events.rs` const `token-guard:auto-handoff`: default true, missing or non-boolean value loads true, set persists, change emits settings event. Tests beside `store/idle_stop.rs`'s. (FR-001, FR-018)
- [ ] R03 [RED then GREEN] handoff restart sequence (Director ruling (d)) for automatic and forced handoffs only: write the summary, cancel this Session's subagents, `proc.stop()` (tree-kill of this Session's own omp PID only), then launch the new Conversation through the Stopped-launch path (`start_with_message.rs:40-48`). RED tests: (1) the order summary, cancel, stop, launch; (2) a failed summary stops nothing; (3) kill scope is this Session's own omp PID, never by image name, never another Session's PID; (4) checklist, goal, Away mode and working mode each survive the restart through the Stopped-launch path. Test that `cancel_this_session_work` cancels running and `background: true` subagents of this Session only, with another Session's agent untouched. New `session/auto_handoff_cancel.rs` reuses `pause_subagents.rs:69-70`. Manual **Hand off now** keeps today's path. (FR-007, SC-002)
- [ ] R04 [GREEN] `session/auto_handoff.rs` state + `next_step` (R01 goes green); one field in `agent/mod.rs`, reset in `on_conversation_reset` (`token_guard.rs:69-79`).
- [ ] R05 [RED] `session/auto_handoff_carry.test.rs`: after a handoff the checklist, goal, Away/working mode are identical in the new Conversation; first message is summary plus "continue" and the Session is not paused. Then GREEN fixes in `handoff.rs` if any resets. (FR-008, FR-009, SC-001)
- [ ] R06 [RED] `agent_tools/handoff_tool.test.rs`: refused below 500, with setting off, with handoff in progress or done, bad input (empty, over 12,000, extra property, non-object); accepted at 500 stores the summary and defers to settle. (FR-004, FR-005, FR-016, SC-005)
- [ ] R07 [GREEN] `handoff_tool_schema.rs`, `handoff_tool.rs`, `router_native.rs` arm, `ToolAccess.auto_handoff`, `tools_for`, `overlay.rs`; update `mod.test.rs:24` and `sessions.test.rs:167` tool lists (existing assertions change with the new tool, not re-pinned); the tool registers at Conversation start, with no mid-session re-send. (FR-004, FR-015)
- [ ] R08 [RED] `session/auto_handoff_notice.test.rs`: notice queued once with call count and grace; not again after a failure or after a new Conversation until 500 again; setting off queues nothing and the prompt is byte-identical to today's. (FR-002, FR-003, SC-003, SC-004)
- [ ] R09 [RED] `session/auto_handoff_forced.test.rs`: forced at notice+100 at idle only; never mid-turn (settle-only); summary marks it forced; setting turned off after the notice cancels it. (FR-006, SC-006)
- [ ] R10 [GREEN] wire the notice (`on_frame` after `record`) and the forced check (`on_turn_settled`) to `next_step`; both through the one-per-Conversation flag shared with the manual `tokenGuard.handoff` (`ipc/token_guard.rs:48`). (FR-002, FR-006, FR-010)
- [ ] R11 [RED then GREEN] `session/auto_handoff_fail.test.rs`: summary fails, new Conversation fails: old Conversation intact, agent notified (`notice_with`), event `failed` with the reason, no automatic retry, manual `tokenGuard.handoff` still allowed. (FR-011, SC-007)
- [ ] R12 [GREEN] emit `token-guard:auto-handoff` for `notified`, `started`, `done`, `failed`. (FR-012)
- [ ] R13 [RED then GREEN] `session/auto_handoff_toggle.test.rs`: setting on mid-Conversation does not register the tool until the next Conversation; setting off mid-Conversation stops the notice and the forced handoff at once and the tool refuses with "Automatic handoff is off". (FR-015)
- [ ] R14 [RED then GREEN] `session/auto_handoff_seam.test.rs`: pure `threshold(is_debug, env_value)` returns 500 when `is_debug` is false whatever the env value, and the override when true; the env var is `REFRACT_TEST_AUTO_HANDOFF_CALLS`, read only under `cfg(debug_assertions)`. Release ignores it. (FR-019)
- [ ] R15 [RED then GREEN] `session/auto_handoff_stop.test.rs`: the automatic and forced restart uses the user-stop path (`shutdown()`, `stop_requested`), then waits for `!has_process()` and `status == Stopped` before the Stopped-launch (model: `working_mode/mod.rs:451-482`). RED test that fails with a bare `proc.stop()`: running subagents settle `UserStop` (not `Crash`, `frame.rs:369-373`), status reaches `Stopped`, and the new Conversation starts through `start_with_conversation(None)` (`start_with_message.rs:45-46`), not `start_new_conversation`. A second case: the launch is not attempted while the process is gone but the status is not yet `Stopped`. (Director trap 1, plan item 5)
- [ ] R16 [RED then GREEN] `session/auto_handoff_spawn.test.rs`: the forced handoff is `tokio::spawn`ed, never awaited inline in `on_turn_settled`. RED test: with a fake omp whose summary turn replies only after the frame loop reads the next frame, `handle_frame(session_settled)` returns promptly, the frame loop keeps reading during the forced handoff, and `hand_off` completes (an inline call blocks until the 180 s `SUMMARY_TIMEOUT_SECS`, so the test uses a short deadline). Also: when the forced handoff claims a settle, `run_shake` does not run for that settle, and the status stays `Idle` through the `hand_off` idle check (`handoff.rs:26`). (Director trap 2, plan item 4)

## Phase U: Renderer

- [ ] U01 [RED] `settings/AutoHandoffSetting.test.tsx`: shows **Automatic handoff** on by default (absent reads true), toggling calls `setAutoHandoff`; built from the shared switch row; accessible name and described-by help line. (FR-001, FR-014)
- [ ] U02 [GREEN] the setting row in the Settings Agent section; `Settings.autoHandoff?` in `model.ts`, `setAutoHandoff` and `onTokenGuardAutoHandoff` in `ipc.ts` and the preload bridge.
- [ ] U03 [RED] `chat/LongConversation.test.ts`: setting on shows "Automatic handoff is on" and **Hand off now**; setting off renders the exact current markup (snapshot of today's string, asserted equal); the failure banner shows the error and **Hand off now**. (FR-013, SC-003, SC-007)
- [ ] U04 [GREEN] banner copy in `LongConversation.tsx`, `composerBanners.ts`, `ComposerBannerSlot.tsx`; the store applies the event `failed` and `done` phases (`handoffError`, `handoffNotice`).
- [ ] U05 [RED then GREEN] `state/token-guard.test.ts`: event phases update the store; a Conversation change clears them.
- [ ] U06 [CHECK] `pnpm check:ui-text`, narrow-pane layout rules R1-R10 for the banner (`docs/design/layout-rules.md`), a11y: banner role and focus order.
- [ ] U07 [RED then GREEN] if the setting row shows helper text, it states that ON applies from the next Conversation and OFF applies at once; any renderer threshold override is compiled out of production builds and a test proves it. (FR-014, FR-019)

## Phase J: Join

- [ ] J01 `scripts/verify-tauri-fake-omp.mjs`: recorded-frame branch for `refract_handoff` and the `REFRACT_TEST_AUTO_HANDOFF_CALLS` seam (debug builds only). **Run full `ci:local` after this change** (shared script).
- [ ] J02 `scripts/verify-tauri-2670.mjs`: notice shows, tool handoff, forced handoff, banner copy, setting off unchanged. (SC-008) Also: start a `sleep 600` job, hand off, show its PID is gone; a control `sleep` started outside omp survives. `security-auditor` reviews the kill scope.
- [ ] J03 `docs/PLAN.md` row for #2670 set to done with the PR numbers; `CONTEXT.md` terms **Automatic handoff** and **Forced handoff** (glossary only).
- [ ] J04 five-reviewer gate (`code-reviewer`, `test-reviewer`, `security-auditor` reviewing the `REFRACT_TEST_AUTO_HANDOFF_CALLS` seam specifically; plus `accessibility-auditor` and `ui-architect-v3` for the banner and setting), final-delta check after any change.
- [ ] J05 final hold: `pnpm ci:local`, live check on a private exe copy with `gitHead` equal to HEAD, PR via `gh stack`, merge, reap.

## Dependencies

R01 before R04; R02 before U02 and R10; R03 and R15 before R10; R16 before R10; R06 before R07; R08, R09, R11 before R10/R12; R05 before J02. U01 before U02, U03 before U04, U05 after U04. J needs R and U done.

## Test-file mapping (as built)

The R-task tests live in these files, not in `auto_handoff_{notice,forced,toggle,seam,stop,spawn}.test.rs`: `session/auto_handoff.test.rs`, `auto_handoff_fail.test.rs`, `auto_handoff_settings.test.rs`, `auto_handoff_settle.test.rs`, `auto_handoff_run.test.rs`, `auto_handoff_recovery.test.rs`; `session/agent/auto_handoff_settle.test.rs`, `auto_handoff_gap.test.rs`, `auto_handoff_steps.test.rs`, `auto_handoff_recovery.test.rs`; `agent_tools/handoff_tool.test.rs`, `handoff_tool_gate.test.rs`, `handoff_registration.test.rs`.
