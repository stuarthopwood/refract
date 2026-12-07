# Analysis: Stop idle agents after a configurable time (#846)

Read-only consistency check of spec.md, plan.md and tasks.md (2026-11-30), against this worktree (`origin/main` at `30264d396`).

| Check | Result |
|---|---|
| Every FR (001 to 012) has a task | Yes, see the Coverage table in tasks.md (FR-012 is out of scope) |
| Every SC (001 to 006) has a task | Yes (T012, T013) |
| Tests | None added by design (Decided 6); the pure `select_idle` keeps a later test cheap; T012 is the live check |
| Files named exist | Verified by reading: `stop_core.rs`, `launch.rs` (`shutdown`), `agent/mod.rs` (`set_status`, `write_status`), `sessions_agent.rs` (`can_auto_start`), `manager.rs` (`set_visible`), `store/settings.rs`, `settings_session_cleanup.rs`, `settings-store.ts`, `SessionCleanupGroup.tsx`, `sessionDisplay.tsx` (`StateIcon`), `ChatPane.tsx`, `MessageInput.tsx`, `AdvisoryRow.tsx`, `sync-store.ts`, `shared/ipc.ts`, `shared/model.ts`. New files are marked "new" |

## Findings

1. **Unverified (INFERENCE)**: where `lastActivityAt` is updated after creation (only `sessions_lifecycle.rs:159` was read); T006 must find it or add the touch. Owner: T006.
2. **Unverified (INFERENCE)**: no `WindowEvent::Focused` handler exists in the Rust shell (one grep, none found); T006 confirms before adding.
3. **Unverified (INFERENCE)**: whether the exit watcher can overwrite `idle-timeout` with `agent-exited` after `shutdown()`; plan Design 2 and T004 own it. `launch.rs` documents the stop flag is set first, "so this exit is not read as a crash", which suggests it is safe.
4. **Unverified (INFERENCE)**: an existing `get_state` wrapper (T005); probe used `get_state` directly over RPC.
5. **Not probed**: goal mode (`goal` was null in all probes) and the paused turn. The spec treats paused as not idle and relies on `isSettled` documenting a held goal turn as unsettled (`omp://rpc.md`). Live check T012 should include one goal or paused Session if cheap.
6. **Probe caveat**: a Session closed before its first message is persisted was not resumed by `--continue`; a Session with no persisted message is unlikely to be idle-eligible (no `lastActivityAt` past creation) but the build should skip Sessions that never ran (INFERENCE).
7. **Open INFERENCES** in the spec Clarifications (upper bound 10080 minutes, 3 s probe timeout, paused counts as not idle) are not product decisions; Stuart can overrule.
8. No contradiction between the three documents.
