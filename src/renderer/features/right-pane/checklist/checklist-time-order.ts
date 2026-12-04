import type { ChecklistItem } from '../../../../shared/checklist'
import { dueAt, isOverdue } from './time-box'

/** The time headings, earliest first. This is the text the panel shows (FR-654). */
export const TIME_GROUPS = ['Overdue', 'Today', 'Later', 'No date'] as const
export type TimeGroup = (typeof TIME_GROUPS)[number]

/** A run of steps under one heading; `heading` is null for the plain list and for the complete steps below the groups. */
export interface TimeRun {
  heading: TimeGroup | null
  items: ChecklistItem[]
}

function endOfToday(now: number): number {
  const day = new Date(now)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
}

/** A step's own group, from its due instant alone; the inheritance below can only move it up. */
function ownRank(item: ChecklistItem, now: number, tomorrow: number): number {
  const due = dueAt(item)
  if (due === null) return 3
  if (isOverdue(item, now)) return 0
  return due < tomorrow ? 1 : 2
}

/**
 * Display order for the lists (FR-653, FR-654); the stored order is untouched. A step takes the earliest group and
 * due instant among itself and every unfinished step that transitively waits on it, so a dependency is pulled up
 * with its dependent and never sits below it. With no timed unfinished step the list is returned as stored.
 */
export function orderByTime(items: readonly ChecklistItem[], now: number): TimeRun[] {
  const open = items.filter((item) => item.status !== 'complete')
  const complete = items.filter((item) => item.status === 'complete')
  if (!open.some((item) => item.timeBox !== undefined)) return [{ heading: null, items: [...items] }]

  const tomorrow = endOfToday(now)
  const dependents = new Map<string, ChecklistItem[]>()
  for (const item of open) {
    for (const dependency of item.waitingOn ?? []) dependents.set(dependency, [...(dependents.get(dependency) ?? []), item])
  }
  const effective = new Map<string, { rank: number; due: number }>()
  const resolve = (item: ChecklistItem, path: ReadonlySet<string>): { rank: number; due: number } => {
    const known = effective.get(item.id)
    if (known !== undefined) return known
    const own = dueAt(item)
    let result = { rank: ownRank(item, now, tomorrow), due: own ?? Number.POSITIVE_INFINITY }
    // A cycle cannot occur (FR-331); the path guard only keeps a corrupt file from recursing forever.
    for (const dependent of path.has(item.id) ? [] : (dependents.get(item.id) ?? [])) {
      const inherited = resolve(dependent, new Set(path).add(item.id))
      result = { rank: Math.min(result.rank, inherited.rank), due: Math.min(result.due, inherited.due) }
    }
    effective.set(item.id, result)
    return result
  }

  const stored = new Map(items.map((item, index) => [item.id, index]))
  const keyed = open.map((item) => ({ item, ...resolve(item, new Set()) }))
  keyed.sort((a, b) => a.rank - b.rank || a.due - b.due || stored.get(a.item.id)! - stored.get(b.item.id)!)

  const runs: TimeRun[] = []
  for (const { item, rank } of keyed) {
    const heading = TIME_GROUPS[rank]!
    const last = runs.at(-1)
    if (last?.heading === heading) last.items.push(item)
    else runs.push({ heading, items: [item] })
  }
  if (complete.length > 0) runs.push({ heading: null, items: complete })
  return runs
}
