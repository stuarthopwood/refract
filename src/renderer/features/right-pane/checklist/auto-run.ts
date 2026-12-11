import { CHECKLIST_CAPS, type AutoRunState, type ChecklistItem } from '../../../../shared/checklist'
import type { AutoRunClearedReason } from '../../../../shared/ipc-checklist'
import { dueAt } from './time-box'

/** The instant a step's scheduled run waits for, in UTC ms; mirrors Rust `auto_run::run_instant`. Null with no run, or while the instant is not known (a duration box before the step starts). */
export function runInstant(item: ChecklistItem): number | null {
  const run = item.autoRun
  if (run === undefined) return null
  if (run.when === 'due') return dueAt(item)
  if (run.when === 'windowStart') {
    if (item.timeBox?.kind !== 'window') return null
    const start = Date.parse(item.timeBox.start)
    return Number.isNaN(start) ? null : start
  }
  const at = run.at === undefined ? Number.NaN : Date.parse(run.at)
  return Number.isNaN(at) ? null : at
}

/**
 * Where the run stands at `now`. Rust stamps `ran` and `missed` and sends the state with every snapshot; the one change
 * the panel makes between snapshots is `armed` to `missed` once the run is more than `AUTO_RUN_LATE_MS` late, which is
 * the same rule as `auto_run::state`, so the chip does not wait for the scheduler's next emit.
 */
export function autoRunState(item: ChecklistItem, now: number): AutoRunState {
  if (item.autoRun === undefined) return 'off'
  const state = item.autoRunState ?? 'armed'
  if (state !== 'armed') return state
  const instant = runInstant(item)
  return instant !== null && now - instant > CHECKLIST_CAPS.autoRunLateMs ? 'missed' : 'armed'
}

/** Each step's run state now, keyed by item id. */
export function autoRunStates(items: readonly ChecklistItem[], now: number): Map<string, AutoRunState> {
  return new Map(items.map((item) => [item.id, autoRunState(item, now)]))
}

/** Milliseconds to the next repaint for a waiting run: its instant, then the moment it is more than `AUTO_RUN_LATE_MS` late. Null when none is ahead. */
export function msToNextRunChange(item: ChecklistItem, now: number): number | null {
  if (item.status === 'complete' || autoRunState(item, now) !== 'armed') return null
  const instant = runInstant(item)
  if (instant === null) return null
  return now < instant ? instant - now : instant + CHECKLIST_CAPS.autoRunLateMs - now
}

const heldState = (item: ChecklistItem): AutoRunState => item.autoRunState ?? (item.autoRun === undefined ? 'off' : 'armed')

/** Whether `incoming` moves a step's run state on from `held` without a `rev` bump; `ran` or `missed` back to `armed` is an older snapshot arriving late. */
export function autoRunProgressed(held: readonly ChecklistItem[], incoming: readonly ChecklistItem[]): boolean {
  const before = new Map(held.map((item) => [item.id, heldState(item)]))
  return incoming.some((item) => {
    const was = before.get(item.id)
    const is = heldState(item)
    return was !== undefined && was !== is && !((was === 'ran' || was === 'missed') && is === 'armed')
  })
}

const CLEARED_SENTENCE: Readonly<Record<AutoRunClearedReason, string>> = {
  owner_human: 'because you now own it',
  not_agent_completable: 'because the agent can no longer complete it',
  time_box_removed: 'because its time box was removed',
  time_box_changed: 'because its time box changed',
  complete: 'because it is complete'
}

/** The line that says a step's scheduled run was turned off, and why, so the change is never silent. */
export const autoRunClearedMessage = (reason: AutoRunClearedReason): string => `Scheduled run turned off ${CLEARED_SENTENCE[reason]}`

/** The `ItemRefusal` code a cleared scheduled run is stored under; the row shows it as a notice, not an error. */
export const AUTO_RUN_CLEARED_CODE = 'auto_run_cleared'
