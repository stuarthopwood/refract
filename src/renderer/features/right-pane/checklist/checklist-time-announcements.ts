import type { ChecklistItem } from '../../../../shared/checklist'
import { timeLabel, timeState, type TimeState } from './time-box'

/** Each step's time state now, keyed by item id. */
export function timeStates(items: readonly ChecklistItem[], now: number): Map<string, TimeState> {
  return new Map(items.map((item) => [item.id, timeState(item, now)]))
}

/** The states of all steps as one string, which changes only when some step enters another state: what an announcer needs from the clock, and no more. */
export function timeStatesKey(items: readonly ChecklistItem[], now: number): string {
  return items.map((item) => timeState(item, now)).join()
}

/**
 * The sentences for steps that entered `warning` or `overdue` since `before`, and the states to compare against
 * next time. A step first seen already in one of them is not news: the panel opening must not read out old alarms.
 */
export function timeAnnouncements(before: ReadonlyMap<string, TimeState>, items: readonly ChecklistItem[], now: number): { lines: string[]; states: Map<string, TimeState> } {
  const states = timeStates(items, now)
  const lines: string[] = []
  for (const item of items) {
    const was = before.get(item.id)
    const is = states.get(item.id)
    if (was === undefined || is === undefined || was === is || (is !== 'warning' && is !== 'overdue')) continue
    const label = timeLabel(item, now)
    if (label !== null) lines.push(`${item.text}: ${label}`)
  }
  return { lines, states }
}

/**
 * One clock change: the sentence to speak (null when nothing entered `warning` or `overdue`) and the states to pass next time.
 * With no `before` the states are only recorded, so the first look at a checklist speaks nothing.
 */
export function followTimeStates(before: ReadonlyMap<string, TimeState> | null, items: readonly ChecklistItem[], now: number): { message: string | null; states: Map<string, TimeState> } {
  if (before === null) return { message: null, states: timeStates(items, now) }
  const { lines, states } = timeAnnouncements(before, items, now)
  return { message: lines.length === 0 ? null : lines.join('. '), states }
}
