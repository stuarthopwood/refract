# Data model: Checklist auto-run (#2644)

Files: `src-tauri/src/checklist/model.rs` (Rust, source of truth) and `src/shared/checklist.ts` (TypeScript mirror). `FILE_VERSION` 4 -> **5**.

## Item: `autoRun` (new, optional, developer-written)

```
autoRun?: { when: "due" | "windowStart" | "at", at?: string }   // `at` is UTC ISO 8601, required when `when` = "at"
```

| Rule | Detail |
|---|---|
| Needs | `agentCompletable`, `owner != human`, a `timeBox`, status not `complete` |
| `when` by box | `due` box: `due`, `at`. `window` box: `due`, `windowStart`, `at`. `duration` box: `at` only |
| `at` | In the future when set (FR-011); must be a valid instant in the same format as `createdAt` |
| Cleared by | owner set to `human`, `agentCompletable` off, `timeBox` removed, status `complete`. The clearing op reports `autoRunCleared: <reason>` |
| Written by | the developer only, through `checklist.mutate` op `setAutoRun` (new). Not in the agent's `refract_checklist` write ops; present in `get` output |
| Rev | A `setAutoRun` edit **does** bump `rev` and appears to the agent in `userChanges` as a developer edit of the step (the agent may see that a run is armed); the run records below do not |

Run instant (Rust `auto_run::run_instant(item) -> Option<i64>`):

| `when` | Instant |
|---|---|
| `due` | `time_box::due_at(item)` (a duration box has none) |
| `windowStart` | the window's `start` |
| `at` | `autoRun.at` |

## `TimerEntry` (existing) gains two stamps

```
runFiredAt?:  string   // the scheduled turn was sent (or Run now sent it) at this instant
runMissedAt?: string   // the run was found missed, or failed, at this instant
```

- `is_blank` includes both; `prune` is unchanged (gone or complete steps drop their entry).
- A stamp counts for an instant only when it is `>=` that instant (the `is_done` rule in `alarms.rs`), so an edit that moves the instant leaves the run armed; a stamp ahead of a clock that moved back is cleared by `rearm`.
- `rearm_run(file, list, item)` clears both stamps. It runs inside every op that changes `autoRun`, `timeBox`, or a window/due instant, and when `Run now` completes (so the step is not left Missed).
- Never in `userChanges`, never bumps `rev`.

## `SendRecord` and the envelope gain a trigger

```
trigger?: "scheduled" | "runNow"     // absent = the Do this step button (and every ask / value)
```

- Envelope: an optional attribute after `action`: `<checklist-item checklist=".." item=".." rev=".." action="complete" trigger="scheduled">`. `parse` accepts both with and without it; an unknown value makes the text a plain user turn (the existing one-envelope rule).
- `complete_body` gains a first sentence when scheduled: "This is a scheduled run: the developer set it up earlier and may not be watching." Run now: no extra sentence (the developer is watching).
- `MessageSource { kind: "checklist-item", ..., trigger?: "scheduled" | "runNow" }` on the renderer side.

## Derived state (renderer and Rust mirror, pure)

`auto_run::state(item, entry, now) -> AutoRunState`:

| State | When |
|---|---|
| `off` | no `autoRun` |
| `armed` | `run_instant > now`, or `<= now` within `LATE_MS` and not yet stamped (about to fire) |
| `ran` | `runFiredAt >= run_instant` |
| `missed` | `runMissedAt >= run_instant` and not `ran` |

The panel receives `armed`/`ran`/`missed` as part of the `checklist` payload (`autoRunState` per item, computed on the Rust side from the file and clock at emit time; the renderer also recomputes `armed -> missed` locally from its own clock tick so it matches the existing time-chip tick, same as `time_box.state`).

## Constants (Rust `model.rs`, mirrored)

```
pub const AUTO_RUN_LATE_MS: i64 = 120_000;   // FR-008
```
