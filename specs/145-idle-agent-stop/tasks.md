# Tasks: Stop idle agents after a configurable time (#846)

Each task is for a fresh, narrow worker. Constraints for all: no new tests while prototyping (AGENTS.md #605); why-only comments; files under 600 lines (`check:file-size`); no new dependency; one heavy build at a time; no builds mid-task except the task's own named check. Paths are repo-relative; "new" means created by the task. Live checks follow `skill://refract-tauri-live-check-isolation`.

**Slice A progress (Lane1272B2).** T001, T002 done (`store/idle_stop.rs`, `ipc/settings_idle_stop.rs`; the store modules live in `store/`, not `store/settings/`, per the existing `#[path]` convention). Answers to the four unverified points, by reading code:
- `lastActivityAt`: a grep of `src-tauri/src` finds it set at creation and read by `agent_tools/sessions.rs`; no update path on agent frames was found, so T006 must add a touch.
- Window focus: no `WindowEvent::Focused` handler exists; T006 adds one.
- Exit watcher: `frame.rs` `handle_exit` returns early when `stop_requested` was set (launch already recorded the status), and `shutdown()` sets `stop_requested` first, so `agent-exited` does not overwrite a stop marker written after `shutdown()`; T004 must still write the marker under the status lock after the exit settles.
- `get_state` wrapper: none in `omp/`; `omp/process/latency.rs` only names the command. T005 sends it through `request_rpc` (`session/agent/lane_support.rs`).

## Phase 1: Settings (Rust and IPC)

- [ ] T001 [US4] FR-001. New `src-tauri/src/store/settings/idle_stop.rs` (`KEY`, `parse`, `write`, default 60, null = never, `valid_idle_stop_minutes`); wire into `src-tauri/src/store/settings.rs` (the `parse` call near `:277`, the known-keys list near `:356`, `write` near `:510`, the `Settings` struct, `pub use`). Check: `cargo check`.
- [ ] T002 [US4] FR-001. New `src-tauri/src/ipc/settings_idle_stop.rs` (`settings.setIdleStopMinutes`, `invalid-argument` for a value under 5 or over the bound), registered in `src-tauri/src/ipc/mod.rs` next to `:188`. Surface the field in the settings wire shape (follow how `session_cleanup` reaches the renderer).

## Phase 2: Lifecycle (Rust)

- [x] T003 [US2] FR-007. Add `idle-timeout` to `can_auto_start` in `src-tauri/src/ipc/sessions_agent.rs:32` (do not add it to `can_resume_session`); extend the reason lists in `src-tauri/src/agent_tools/sessions.rs:43-47`.
- [x] T004 [US1] FR-006. In `src-tauri/src/session/agent/` add `mark_idle_stopped()` (sets `Stopped`, `idle-timeout`, `stoppedAt`, never marks termination unexpected); confirm `shutdown()` in `launch.rs:493-526` and the exit watcher do not overwrite it as `agent-exited`. Expose `stoppedAt` in `summary_fields`/`runtime_view` (`mod.rs:379,409`).
- [x] T005 [US1] FR-003. In `src-tauri/src/session/agent/` add a `settle_probe()` that sends `get_state` to the live process with a 3 s timeout and returns `isSettled == true` only; any error returns false. Find the existing `get_state` call path first (INFERENCE: a `get_state` wrapper already exists in `omp/`).
- [x] T006 [US3] FR-004. New `src-tauri/src/session/idle_reaper/focus.rs`: `WindowFocus` state (`focused`, `focus_lost_at`), a setter called from a `WindowEvent::Focused` handler in `src-tauri/src/lib.rs`; `SessionManager::set_visible` (`session/manager.rs:404`) stamps `last_shown_at`. Surface `last_activity_at` updates on agent frames if not already done (`ipc/sessions_lifecycle.rs:159` is only creation). Done: the activity touch is in memory, on every status write (`AgentState.idle_stop`), so no per-frame disk write.
- [x] T007 [US1] FR-002, FR-003, FR-005, FR-011. New `src-tauri/src/session/idle_reaper.rs`: pure `select_idle(trigger, now, settings, candidates)`; one-minute interval started at app setup (pattern: `session/cleanup/scheduler.rs`); per candidate take `try_lock_resuming`, re-check, `settle_probe`, `shutdown`, `mark_idle_stopped`. Register `mod` in `session/mod.rs`.

## Phase 3: Renderer

- [x] T008 [US2] FR-007. Add `'idle-timeout'` to the unions in `src/shared/model.ts:274` and `src/shared/ipc.ts:150,181,244`; update the mirrors: `features/chat/MessageInput.tsx:220`, `features/chat/ChatPane.tsx:113-123`, `features/chat/AdvisoryRow.tsx:128`, `state/sync-store.ts:104`, `src/shared/canResumeSession.ts` (stays false).
- [x] T009 [US4] FR-001. Add `settings.setIdleStopMinutes` to `src/shared/ipc.ts` (`:410`, `:707`), `src/renderer/tauri-bridge/index.ts:359`, `src/renderer/state/settings-store.ts:260` (degrade to never on a shell without the setter), and new `src/renderer/features/settings/IdleStopGroup.tsx` mounted in `SessionsSection.tsx` (labelled Select plus a number field for Custom; model on `SessionCleanupGroup.tsx`).
- [x] T010 [US1] FR-008. Add a `sleeping` variant (`MoonIcon`, muted, text "Sleeping") to `StateIcon` in `src/renderer/features/sessions/sessionDisplay.tsx:229` and the display-status derivation; ensure Session row, chat header and details card use it for `stopped` + `idle-timeout`.
- [x] T011 [US2] FR-008, FR-009, FR-010. In `ChatPane.tsx`, `describeStopReason` (`:69`) returns "Stopped after N min idle"; show the wake hint "Send a message to wake this Session" instead of the stop banner; sending wakes via the existing not-started path. Done renderer-side: the "Stopped after N min idle" text lives on the details card (`describeIdleStop`, N from the current setting), the pane shows the hint.

## Phase 4: Verify

- [ ] T012 [P] [US1-US3] SC-001 to SC-005. Scratch debug build with isolated data: custom limit 5 min, idle Session off screen, confirm sleeping state and process gone; reopen and send a message (wake time, draft survives); visible-and-focused Session not stopped; background job Session not stopped. Record freed private commit and wake time on #846; screenshots under the PR.
- [ ] T013 SC-006. `cargo check`, `pnpm typecheck`, lint, `check:file-size`.

## Coverage

| Requirement | Task |
|---|---|
| FR-001 | T001, T002, T009 |
| FR-002, FR-005, FR-011 | T007 |
| FR-003 | T005, T007 |
| FR-004 | T006, T007 |
| FR-006 | T004, T007 |
| FR-007 | T003, T008 |
| FR-008 | T010, T011 |
| FR-009, FR-010 | T011 |
| FR-012 | out of scope |
| SC-001 to SC-006 | T012, T013 |

## File map by build slice

- Slice A (Rust): T001 to T007. Slice B (renderer): T008 to T011, can start in parallel after T001/T002 field shape is agreed. Slice C: T012, T013.

## Phase 5: Convergence

- [x] T014 FR-003, SC-006. `settle_probe` keeps its 3 s budget but takes it from `settle_probe_within(timeout_ms)`, so `idle_stop_rpc.test.rs` waits on the stub's reply (5 min bound) instead of racing node's start-up; the no-answer test warms the stub and probes a gated `get_state` with 200 ms (partial)
