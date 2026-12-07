# Feature Specification: Stop idle agents after a configurable time (#846)

**Feature Branch**: `feat/846-idle-stop`
**Created**: 2026-11-30
**Status**: Clarified (answers taken from the issue and its "Decided (Away Mode grill, Skippy, 2026-11-30)" comment)
**Input**: GitHub issue #846. Route: Specify (new spec). Probe evidence: `C:/Users/shopwood/AppData/Local/Temp/scratch/lane-1272b/evidence/` (`p1-idle-summary.json`, `p2-summary.json`, `p3-summary.json`, frames) and the probe-results comment on #846.

Items marked **INFERENCE** are not verified and are not product decisions.

## Clarifications

### Session 2026-11-30

- Q: Which triggers are built? A: The timer only. The reaper's selection function takes a trigger argument so the memory-pressure trigger (#512, #560) can add itself without a second policy (Decided 1).
- Q: Setting name, default, choices? A: `idleStopMinutes: number | null`, default 60, `null` is Never; choices Never, 15, 30, 60, 120, 240 minutes and Custom (minimum 5); live, no restart (Decided 2).
- Q: What does a sleeping Session look like? A: a muted `MoonIcon` plus text, never colour alone, as a new `StateIcon` variant (Decided 3).
- Q: Which Sessions are spared? A: one open in a pane is spared only while the window is focused; losing focus starts the clock from the later of last activity and focus loss (Decided 4).
- Q: How is "idle" decided? A: stop only when OMP's `get_state` says `isSettled` is true (probe: idle true; during a turn false; background async job running false; queued follow-up false). An unknown or failed `get_state` means not idle (Decided 5, probe).
- Q: What is lost by a graceful stop of a settled agent? A: nothing that resume does not restore. Todos and messages are restored by `--continue`; nothing auto-runs; a queued follow-up is lost, which is why an unsettled agent is never stopped (probe p3).
- Q: Tests? A: no new unit tests while prototyping (AGENTS.md, Decided 6); acceptance is a live check with a short custom limit in a scratch profile. **INFERENCE**: the pure selection function is still written as a pure function so a later lane can test it.
- Q: Does the stop show a notification? A: no error, banner, toast or OS notification.
- Q: Who owns the focus signal? A: Rust, from the window event; the renderer does not report focus. **INFERENCE** (the issue names lane R10; `sessions.setVisible` already exists, window focus is the missing half).

## User Scenarios & Testing

### US1 (P1): An unattended idle Session frees its agent
A Session whose agent has been settled for longer than the limit, and which is not on screen in a focused window, has its `omp` process stopped gracefully. The Session shows a neutral sleeping state.
**Independent test**: custom limit 5 min (or a debug override, **INFERENCE** see plan), leave a Session idle, confirm the process is gone and the row reads "Sleeping".

### US2 (P1): Reopening or messaging wakes it
Opening a sleeping Session, or sending a message into it, starts the agent again with the normal start progress and model restore. The composer draft survives (spec 010). Wake-up takes a few seconds (cold start measured 1.9 to 6.2 s).

### US3 (P1): Working Sessions are never stopped
A Session that is working, needs the user, has a queue, a running subagent or background job, or is on screen in a focused window is never stopped.

### US4 (P2): Setting
Settings > Sessions has "Stop idle agents after" with Never, 15 minutes, 30 minutes, 1 hour (default), 2 hours, 4 hours, Custom (minimum 5). It applies live.

## Requirements

- **FR-001** A new setting `idleStopMinutes` (`number | null`, default 60, `null` = never) is persisted in `settings.json`, with `settings.setIdleStopMinutes` as the writer, validated (null, or integer >= 5, upper bound **INFERENCE** 10080).
- **FR-002** A single reaper (`session/idle_reaper.rs`) ticks once a minute over the Sessions the manager holds, reads the setting each tick (live), and stops a Session only when every eligibility condition holds.
- **FR-003** Eligibility (all): the Session's own status is `idle`; the agent is not starting, restarting, resuming, archiving or deleting (the per-session `try_lock_resuming` claim is free and no start is queued); no pending approval or question; OMP `get_state.isSettled` is true; no running subagent; no side-chat question in flight; not paused (**INFERENCE**: paused turn counts as not idle); idle time >= limit. Any `get_state` failure or timeout means not eligible.
- **FR-004** Idle time = now minus the latest of `lastActivityAt`, the last moment the Session was in a pane while the window was focused, and the last window focus loss while it was in a pane. A visible Session in a focused window is never eligible.
- **FR-005** The selection step is a pure function taking `(trigger, now, settings, candidates)`, with trigger `Timer` only today, returning the Session ids to stop.
- **FR-006** The stop is the same graceful shutdown archive and `stopAgent` use (`SessionAgent::shutdown`: close stdin, wait, force-kill). It then records `stopReason: 'idle-timeout'` and `stoppedAt`, and emits `session:status`. No error, banner, toast or notification.
- **FR-007** `idle-timeout` is added to the auto-start set in Rust (`can_auto_start`) and to every renderer mirror of it, and `terminated_unexpectedly` stays false for this stop so a passive open starts the agent.
- **FR-008** A sleeping Session is drawn with a muted `MoonIcon` plus the text "Sleeping" (row, chat header, details card "Stopped after N min idle"), never red and never colour alone. The pane shows the hint "Send a message to wake this Session" instead of a stop banner.
- **FR-009** Sending a message to a sleeping Session wakes it, queuing the message until ready as for a not-started Session.
- **FR-010** The stop is silent for assistive technology; the wake-up uses the existing start-progress announcements.
- **FR-011** Never means never: `null` stops the reaper acting; changing the setting applies on the next tick.
- **FR-012** The memory-pressure trigger, a per-Session Keep running pin, the shared daemons (#772, #773), #476 day-scale cleanup, and a stopped-count indicator are out of scope.

## Success Criteria

- **SC-001** With a short custom limit in a scratch profile: an idle off-screen Session is stopped after the limit, its `omp` process is gone, it shows Sleeping.
- **SC-002** Opening it or sending a message wakes it; the draft, todos and transcript survive.
- **SC-003** None of working, needs-you, queued, async work, subagent, visible-and-focused is ever stopped; losing focus starts the clock.
- **SC-004** Fresh profile default is 60 minutes; setting Never stops reaping without a restart.
- **SC-005** Recorded on #846: private commit freed per stopped Session (probe: about 0.55 GB per idle `omp`) and measured wake-up time, from the live check.
- **SC-006** `cargo check`, `pnpm typecheck`, lint, `check:file-size` pass; touched files stay under 600 lines.

## Out of scope
See FR-012. Also the `docs/PLAN.md` row (the controller owns it).
