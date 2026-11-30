# Implementation Plan: Stop idle agents after a configurable time (#846)

**Branch**: `feat/846-idle-stop` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)
**Input**: spec 145 (clarified). Citations are as read in this worktree (`origin/main` at `30264d396`); a path marked "new" does not exist yet; **INFERENCE** marks anything not read.

## Summary

A Rust-only reaper owns the policy: a one-minute `tokio` interval over the `SessionManager`'s agents, a pure `select_idle(trigger, now, settings, candidates)` function, an OMP `get_state` settle check per candidate, and the existing `SessionAgent::shutdown()` for the stop, followed by `stop_reason = "idle-timeout"`. The setting rides the settings store and IPC. The renderer gains the setting control, a `StateIcon` variant, the auto-start mirror and the wake hint. No new dependency.

## Verified facts (read in this worktree)

- Stop: `ipc/sessions_agent/stop_core.rs:7` `stop_core` calls `get_or_create_agent(id).shutdown()`. `session/agent/launch.rs:493-526` `shutdown()` sets `stop_requested`, bumps `shutdown_generation`, clears the handoff queue, cancels a queued start, closes stdin and force-kills after the grace period. Archive uses it at `ipc/sessions_lifecycle/archive_core.rs:32`.
- Status: `session/agent/mod.rs:307` `write_status` and `:327` `set_status(status, stop_reason: Option<&'static str>, detail)`; `:341` `set_stopped_unless_already_stopped` is the crash path. `AgentState` (`:80-129`) holds `status`, `stop_reason`, `queue_follow_up`, `pending`, `stop_requested`.
- Auto-start: `ipc/sessions_agent.rs:32` `can_auto_start(stop_reason, terminated_unexpectedly)` allows `None | "not-started" | "worktree-missing"`; unknown reasons fail closed. `can_resume_session` (`:47`) offers Resume only for `agent-exited` or termination.
- Stop reason strings are also in `agent_tools/sessions.rs:43-47` (a list that includes `not-started`, `agent-exited`, `worktree-missing`, `stopped-on-request`), `ipc/mod.rs:298` (an error-code list **INFERENCE**: different purpose).
- Renderer mirrors of the stop reason union: `src/shared/model.ts:274`, `src/shared/ipc.ts:150,181,244` (literal union `'agent-exited' | 'worktree-missing' | 'start-failed' | 'not-started'`); behaviour that mirrors `can_auto_start`: `MessageInput.tsx:220` (`notStarted`), `ChatPane.tsx:113-123` (`showBanner` excludes only `not-started`), `AdvisoryRow.tsx:128`, `state/sync-store.ts:104` (auto-open of `not-started`), `shared/canResumeSession.ts` (+test), `ChatPane.tsx:69` `describeStopReason`.
- Visibility: `ipc/sessions_agent.rs` registers `sessions.setVisible`; `session/manager.rs:404` `set_visible` keeps at most two ids; `:395` `is_visible`; agents read it via `visible_ids` (`agent/mod.rs:245`). Window focus is read elsewhere only as `window.is_focused()` (`shell/notifications.rs:123`); no focus-change signal reaches the session layer (**INFERENCE**: a `WindowEvent::Focused` handler is needed; grep found none outside the shell).
- Settings: a struct per concern with `parse`/`write`/`KEY` (`store/settings.rs:277,356,510`; `store/settings/session_cleanup.rs`); IPC setter pattern `ipc/settings_session_cleanup.rs` registered at `ipc/mod.rs:188`; renderer `settings-store.ts:260` `setSessionCleanup`, `shared/ipc.ts:410,707` request name and `window.refract.settings` type, `tauri-bridge/index.ts:359`, UI `features/settings/SessionCleanupGroup.tsx` (a `Select`, grouped with the Sessions section `SessionsSection.tsx`).
- `lastActivityAt`: set in `ipc/sessions_lifecycle.rs:159` at creation; the update path on agent frames is **not read** (**INFERENCE**: T002 finds it or adds a touch in the settle handler).
- Scheduler pattern: `session/cleanup/scheduler.rs` (auto-archive scheduler); `omp/process.rs:782` shows the `tokio::time::interval` idiom.
- `StateIcon`: `src/renderer/features/sessions/sessionDisplay.tsx:229` `StateIcon({ status, style, tone })`, `SessionDisplayStatus`, `StatusStyle` (#482).
- Probe (evidence dir above): `get_state.isSettled` true only for a quiet agent; false during a turn, with a background async job, and with a queued follow-up. Graceful stop 0.2 to 4.6 s, exit 0. Resume restores todos and messages, not queued follow-ups. Idle `omp` about 0.55 GB private commit; cold start 1.9 to 6.2 s.

## Design

1. **Reason**: `idle-timeout` joins the Rust reason set and every renderer union. `can_auto_start` accepts it; `can_resume_session` does not (a sleeping Session is not a crash).
2. **Stop marker**: after `shutdown()`, the reaper calls a new `SessionAgent::mark_idle_stopped()` that sets `Stopped` with `idle-timeout` and `stoppedAt` (time stored in the registry runtime view next to `stopReason`, **INFERENCE** shape) under the same status lock, and `shutdown()`'s own exit path must not overwrite it as a crash (check `stop_requested` semantics in T004).
3. **Races**: hold `try_lock_resuming(id)` for the whole stop (the same lock resume, archive and delete use); re-check eligibility after taking it and after `get_state`; skip if `shutdown_generation` or `status` changed.
4. **Focus**: a shell hook on the main window's `Focused` event writes `focused` and `focus_lost_at` into a small `WindowFocus` state in `AppState` (new, `session/idle_reaper/focus.rs`); `SessionManager::set_visible` stamps `last_shown_at` for the ids it receives. Idle anchor = max(`lastActivityAt`, `last_shown_at` if shown while focused, `focus_lost_at` if visible).
5. **Setting**: `store/settings/idle_stop.rs` (new, `KEY = "idleStopMinutes"`, default 60, null = never), `settings.setIdleStopMinutes` in `ipc/settings_idle_stop.rs` (new). The reaper reads it each tick.
6. **Renderer**: `SessionsSection` gets an `IdleStopGroup` (Select plus a number input for Custom); `StateIcon` gets `sleeping` rendered `MoonIcon` plus "Sleeping"; `ChatPane` shows the wake hint (a plain-text line) and no banner for `idle-timeout`; `describeStopReason` returns the details-card text "Stopped after N min idle".

## Risks

- A `get_state` hang: use a short timeout (INFERENCE 3 s); timeout means not idle.
- A new window-focus hook is shell code touched by other lanes (epic #797); keep it to one function.
- Wake-up cost up to 6 s on a cold cache; the normal start progress notice covers it.

## Complexity

No constitution violation. New files: `session/idle_reaper.rs`, `session/idle_reaper/focus.rs`, `store/settings/idle_stop.rs`, `ipc/settings_idle_stop.rs`, `features/settings/IdleStopGroup.tsx`.
