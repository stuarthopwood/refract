import { dependencyLayers, dependencyOrder, effectiveRanks, parallelGroups, type ParallelGroup } from '@/lib/dependency-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { hasTimedStep, timeGroupOf, timeRank, type TimeGroup } from './checklist-time-order'
import { visibleItems } from './checklist-view'

export type ListSegment = { kind: 'row'; item: ChecklistItem } | { kind: 'group'; ids: readonly string[]; items: readonly ChecklistItem[] }

/** A run of segments under one time heading; `heading` is null for the plain list and for the complete steps below the groups. */
export interface ListSection {
  heading: TimeGroup | null
  segments: ListSegment[]
}

function toSegments(shown: readonly ChecklistItem[], groups: readonly ParallelGroup[]): ListSegment[] {
  const groupAt = new Map(groups.map((group) => [group.ids[0], group]))
  const segments: ListSegment[] = []
  let groupEnd = 0
  shown.forEach((item, at) => {
    if (at < groupEnd) return
    const group = groupAt.get(item.id)
    if (group === undefined) {
      segments.push({ kind: 'row', item })
      return
    }
    groupEnd = at + group.ids.length
    segments.push({ kind: 'group', ids: group.ids, items: shown.slice(at, groupEnd) })
  })
  return segments
}

/** The shown rows in dependency order, with each run of steps that can run together as one group; layers are read over the whole checklist, so a filter never moves one. */
export function listSegments(items: readonly ChecklistItem[], view: ChecklistView): ListSegment[] {
  const shownIds = new Set(visibleItems(items, view).map((item) => item.id))
  const shown = dependencyOrder(items).filter((item) => shownIds.has(item.id))
  return toSegments(shown, parallelGroups(items, shown))
}

/**
 * The list for a view as headed sections (FR-653, FR-654). With no timed unfinished step it is one plain section in
 * dependency order. Otherwise unfinished steps sort by due instant under their time heading, a step taking the earliest
 * rank among itself and everything that waits on it, and a parallel group never crosses a heading; complete steps
 * (under **All**) follow in stored order. The stored order is never touched.
 */
export function listSections(items: readonly ChecklistItem[], view: ChecklistView, now: number): ListSection[] {
  if (!hasTimedStep(items)) {
    const segments = listSegments(items, view)
    return segments.length === 0 ? [] : [{ heading: null, segments }]
  }
  const shownIds = new Set(visibleItems(items, view).map((item) => item.id))
  const rank = (item: ChecklistItem): number => timeRank(item, now)
  const ranks = effectiveRanks(items, dependencyLayers(items), rank)
  const inherited = new Map(items.map((item, at) => [item.id, ranks[at]!]))
  const headingOf = (item: ChecklistItem): TimeGroup => timeGroupOf(inherited.get(item.id)!)
  const open = dependencyOrder(items, rank).filter((item) => item.status !== 'complete' && shownIds.has(item.id))
  const sections: ListSection[] = []
  for (const segment of toSegments(open, parallelGroups(items, open, headingOf))) {
    const heading = headingOf(segment.kind === 'row' ? segment.item : segment.items[0]!)
    const last = sections.at(-1)
    if (last?.heading === heading) last.segments.push(segment)
    else sections.push({ heading, segments: [segment] })
  }
  const complete = items.filter((item) => item.status === 'complete' && shownIds.has(item.id))
  if (complete.length > 0) sections.push({ heading: null, segments: complete.map((item): ListSegment => ({ kind: 'row', item })) })
  return sections
}
