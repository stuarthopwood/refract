# Contract: checklist auto-run v1 (#2644)

The one interface between the Rust lane and the renderer lane. Neither lane changes it without the join task.

## IPC

| Command | Args | Result | Notes |
|---|---|---|---|
| `checklist.mutate` (existing) op `setAutoRun` | `{ op: "setAutoRun", id, autoRun: { when, at? } \| null }` | the usual `{ checklist }` | `null` turns it off. Errors below |
| `checklist.runNow` (new) | `(sessionId, checklistId, itemId, baseRev)` | `{ delivery: "sent" \| "queued" \| "held", checklist }` | The same turn as `checklist.itemMessage` action `complete`, trigger `runNow`, delivered as a steer. Allowed on an armed, ran or missed step; refuses a complete or non-agent-completable one with the existing `not-agent-completable` code |
| `checklist.itemMessage` (existing) | unchanged | unchanged | Still the **Do this step** button; sends no trigger and does not steer |

Errors for `setAutoRun` (existing `ErrorCode` set plus two new): `not-agent-completable`, `no-time-box` (new), `moment-passed` (new; a past time chosen in setup, so the message points at **Run with agent**; a run that was missed is started with **Run now**), `invalid-input` (field `autoRun.when` or `autoRun.at`), `item-complete`.

## Events

- `checklist.update` (existing) carries each item's `autoRun` and `autoRunState`. The scheduler emits it after stamping a run or a miss, the way `shell/checklist_alarm.rs` emits after an alarm stamp today. **[GAP]** task T016 reads that emit and reuses it unchanged.
- No new Tauri event name.

## Transcript source

`MessageSource` for a checklist turn gains `trigger?: "scheduled" | "runNow"`; the Rust transcript fills it from the send record.

## Accessible names (renderer)

| State | Chip text | Row accessible-name suffix |
|---|---|---|
| armed, due/window | "Runs at 14:00" | ", runs automatically at 14:00" |
| armed, set time | "Runs at 16:15" | same |
| missed | "Missed" + **Run now** button | ", missed, Run now available" |
| ran | "Ran 14:00" | ", ran automatically at 14:00" |

Chip text never relies on colour; the missed chip is the only one with an action.
