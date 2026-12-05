import type { ChecklistItem } from '../../../../shared/checklist'
import { dueAt, isOverdue } from './time-box'

/** The time headings, earliest first. This is the text the panel shows. */
export const TIME_GROUPS = ['Overdue', 'Today', 'Later', 'No date'] as const
export type TimeGroup = (typeof TIME_GROUPS)[number]

/** Room for one due instant per group inside a single sortable number; an instant past it is clamped, which only ever ties. */
const GROUP_SPAN = 1e15
/** Below every group, so a complete step never pulls an unfinished one down when ranks are inherited. */
export const COMPLETE_RANK = TIME_GROUPS.length * GROUP_SPAN

function endOfToday(now: number): number {
  const day = new Date(now)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
}

/** Whether the lists group by time at all: only when an unfinished step has a time box. */
export function hasTimedStep(items: readonly ChecklistItem[]): boolean {
  return items.some((item) => item.status !== 'complete' && item.timeBox !== undefined)
}

/** A step's own sort key from its due instant alone: its group, then the instant, earliest first. */
export function timeRank(item: ChecklistItem, now: number): number {
  if (item.status === 'complete') return COMPLETE_RANK
  const due = dueAt(item)
  if (due === null) return 3 * GROUP_SPAN
  const group = isOverdue(item, now) ? 0 : due < endOfToday(now) ? 1 : 2
  return group * GROUP_SPAN + Math.min(Math.max(due, 0), GROUP_SPAN - 1)
}

/** The heading a rank falls under; an inherited rank is the earliest among a step and everything waiting on it. */
export function timeGroupOf(rank: number): TimeGroup {
  return TIME_GROUPS[Math.min(Math.floor(rank / GROUP_SPAN), TIME_GROUPS.length - 1)]!
}

/**
 * One digit per step: the time group it sorts under at `now`. A sort by `timeRank` moves only when a step changes group
 * (within a group the rank is its due instant, which does not depend on `now`), so a reader that wants the order and not
 * the clock subscribes to this key and ignores every tick that leaves it as it was.
 */
export function timeGroupKey(items: readonly ChecklistItem[], now: number): string {
  return items.map((item) => Math.floor(timeRank(item, now) / GROUP_SPAN)).join('')
}
