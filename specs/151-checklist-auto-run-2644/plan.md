# Implementation Plan: Checklist auto-run (#2644)

**Branch**: `feat/2644-checklist-auto-run` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification, [research.md](./research.md), [data-model.md](./data-model.md), [contracts/checklist-auto-run-v1.md](./contracts/checklist-auto-run-v1.md), [quickstart.md](./quickstart.md)

## Summary

Add a developer-owned `autoRun` setting to a time-boxed, agent-capable step and make the #2643 alarm scheduler send the existing "complete this step" turn at the chosen instant. The turn reuses `item_message::prepare` and `item_message_with`; the new parts are a pure run planner, two run stamps in `timers`, a steer-flavoured delivery, a launch scan of unopened Sessions, a **Run now** command and the renderer's control, chips and card label. File version 4 becomes 5.

## Technical Context

**Language/Version**: Rust (Tauri backend, `src-tauri`), TypeScript with React (renderer).
**Primary Dependencies**: the existing `checklist` module (`alarms.rs`, `timers.rs`, `time_box.rs`, `item_message.rs`, `store.rs`), `session::agent` (`chat.rs`, `idle_stop.rs`), `ipc::checklist_item`, `shell::checklist_alarm`; renderer `features/right-pane/checklist` and `state/checklist-*`.
**Storage**: the Session's checklist JSON file (`ChecklistFile`, `FILE_VERSION` 5).
**Testing**: `cargo test` for the checklist module with the fake `Clock` and a fake `ItemHost`; `vitest` for the renderer; a live check on a scratch build (quickstart.md).
**Target Platform**: Windows desktop Refract (Tauri).
**Performance Goals**: a scheduled turn reaches the agent within 5 s of its instant (SC-001); the launch scan must not delay the window (R7, T019).
**Constraints**: no second clock (FR-017); a run never touches `rev` or `userChanges` (FR-016, FR-018); no retry loop (FR-015); a closed Refract never runs a step late by itself (FR-008).
**Scale/Scope**: tens of Sessions with files, a few armed steps each.

## Constitution Check

Checked against `.specify/memory/constitution.md` (principles I to V read). **I (OMP is the engine)**: the scheduled turn is an ordinary prompt through the existing RPC path; nothing reimplements OMP, and `/btw` is not used (grilled decision; the constitution's `/btw` clause is a side chat with no tools). **II (wire contract)**: the turn uses the same `message` prompt as today's "complete this step"; a steer is sent with the existing `streamingBehavior: steer`; no slash command is sent. **III (lifecycle)**: waking an idle-stopped agent uses the existing `wake_after_idle_stop`/`start` path and never spawns outside the Session's cwd; the normal idle timeout runs afterwards (FR-005). **IV (evidence)**: the one OMP behaviour not yet proven (a steer into a turn that waits on subagents or background jobs, R4) is labelled **[GAP]** in the spec and proven by task T041, not designed around. **V (Tauri security)**: no new capability, plugin or window; one new IPC command (`checklist.runNow`) behind the existing registration. Repo rules from `AGENTS.md` also hold: privacy (FR-020, no step text in new logs), accessibility (FR-014), tests required at `main`, comments minimal, no spec IDs in source comments (PR #2710). No violation.

## Project Structure

### Documentation (this feature)

```text
specs/151-checklist-auto-run-2644/
  spec.md  plan.md  research.md  data-model.md  quickstart.md  tasks.md  analysis.md
  contracts/checklist-auto-run-v1.md
```

### Source touched (two lanes and a join)

```text
Lane R (Rust, cargo)
  src-tauri/src/checklist/model.rs           autoRun, TimerEntry stamps, FILE_VERSION 5, AUTO_RUN_LATE_MS, SendRecord trigger
  src-tauri/src/checklist/auto_run.rs        NEW pure planner: run_instant, state, plan_run (+ auto_run.test.rs)
  src-tauri/src/checklist/time_box.rs        run_instant reuses trigger_instants
  src-tauri/src/checklist/timers.rs          stamp_run_fired, stamp_run_missed, rearm_run, is_blank
  src-tauri/src/checklist/{ops,developer_ops,validate}.rs   setAutoRun op, clearing rules
  src-tauri/src/checklist/{item_message,records}.rs         trigger on the complete turn and its record
  src-tauri/src/checklist/alarms.rs          scan/fire also plan runs; RunSink trait
  src-tauri/src/checklist/store.rs           load every Session file at launch
  src-tauri/src/agent_tools/checklist_envelope.rs           trigger attribute, scheduled sentence
  src-tauri/src/session/agent/chat.rs        steered checklist send
  src-tauri/src/ipc/checklist_item.rs        trigger and steer through item_message_with; checklist.runNow
  src-tauri/src/shell/checklist_alarm.rs     RunSink impl, launch scan, emits
Lane U (renderer, vitest)
  src/shared/checklist.ts (+ .test.ts)       mirror: autoRun, stamps, trigger, FILE_VERSION 5
  src/renderer/features/right-pane/checklist/{TimeBoxFields,ItemForm,ChecklistRow,TimeChip,ChecklistItemControls}.tsx, checklist-status.ts, checklist-announcements.ts
  src/renderer/state/{checklist-item-send,checklist-store}.ts
  src/renderer/features/chat/ChecklistItemSourceLine.tsx
Join (J): live check on a scratch build; docs/PLAN.md row; spec reconcile
```

## Design

1. **Pure planner (`auto_run.rs`)**: `run_instant(item)`, `state(item, entry, now)` and `plan_run(item, entry, now, first_pass_seen_before)` returning `Send`, `Miss`, `None`. Uses the `is_done` stamp rule. No IO; exhaustively testable with the fake clock.
2. **Scheduler**: `alarms::scan` also reports a ripe run; `next_instant` also includes the run instant; `fire` stamps the run (`Send` or `Miss`) in the same store write as any alarm stamp. After the write the scheduler calls `RunSink::run(session_id, checklist_id, item_id, rev)` for each `Send`, **outside** the store lock. A `Miss` stamps and emits only.
3. **RunSink** (implemented in `shell/checklist_alarm.rs`): resolves the Session's home and agent and calls `item_message_with` with `SendAction::Complete`, trigger `Scheduled`, `steer = true`. On `Err` it stamps `run_missed_at` and emits (FR-015). It never retries.
4. **Steer**: `ItemHost::deliver` gains a `steer: bool`; `AppHost` calls a steered `send_checklist_item`. The panel button passes `false`. `send_unheld_with` already wakes an idle-stopped agent, so FR-004's wake needs no new path; a test pins it.
5. **Launch scan**: before the first pass, load each non-archived Session's file in a background task, sequentially, so unopened Sessions are watched. The first pass of a process treats any past instant as Missed (R7).
6. **`setAutoRun` op** validates the rules in the data model, clears on the listed edits, and calls `rearm_run`.
7. **`checklist.runNow`**: thin wrapper over `item_message_with` with trigger `RunNow`, `steer = true`, then `rearm_run` so Missed clears.
8. **Renderer**: a **Run automatically** control in `TimeBoxFields` (choice by box kind, a set-time field), a chip in `TimeChip`/`checklist-status.ts`, the **Run now** button in `ChecklistItemControls`, the card label in `ChecklistItemSourceLine`, announcements in `checklist-announcements.ts`.

## Lane split and ordering

- **Contract first**: `contracts/checklist-auto-run-v1.md` and `data-model.md` are the only shared surface. Lane R and Lane U start together from them.
- **Lane R** owns every file under `src-tauri/`. **Lane U** owns every file under `src/`. No file is in both lanes. The one cross-lane test is `src/shared/checklist.test.ts`, which reads `model.rs` as text for the constants block: Lane U writes the mirror from the data model, and the test turns green only when both lanes are in (checked at the join).
- Cargo is **Lane R only**, one cargo lane at a time on the shared cache (`refract-rust-lanes-orchestration-ops`). Lane U is renderer-only and may run beside it.
- **Join (J)** runs after both lanes: the full local checks, the quickstart live check, and the PLAN row.

## Complexity Tracking

None. The only new module (`auto_run.rs`) exists so the planner is testable without IO.

## Risks

| Risk | Handling |
|---|---|
| omp holds a steer while subagents run (R4 gap) | T041 proves it live; a failure becomes a new task, not a workaround |
| Launch scan slows startup (R7 gap) | T019 measures 200 files and loads in the background |
| Double send (scheduler pass overlaps a manual **Run now**) | the send re-reads the step under the store lock (`prepare` refuses a pending or complete step), so the second is refused and treated as no-op |
| The mirror test couples the lanes | named above; join checks it |
