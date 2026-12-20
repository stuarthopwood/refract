import { dependencyLayers, dependencyOrder, effectiveRanks, parallelGroups, type ParallelGroup } from '@/lib/dependency-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { groupByLabel } from './checklist-groups'
import { hasTimedStep, timeGroupOf, timeRank, type TimeGroup } from './checklist-time-order'
import { visibleItems } from './checklist-view'

export type ListSegment = { kind: 'row'; item: ChecklistItem } | { kind: 'group'; ids: readonly string[]; items: readonly ChecklistItem[] }

/** A run of segments under one time heading inside one checklist group; `heading` is null for the plain list and for the complete steps below the groups. */
export interface ListSection {
  heading: TimeGroup | null
  segments: ListSegment[]
}

/** The sections of one checklist group, in order: the group heading is shown once above them, and is null when no step has a label. */
export interface ListGroup {
  heading: string | null
  sections: ListSection[]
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

/** The sections of the steps in `scope`: layers are read over the whole checklist, so neither a filter nor a group boundary moves one, and a parallel group holds only steps of the scope. */
function scopeSections(items: readonly ChecklistItem[], scope: ReadonlySet<string>, now: number): ListSection[] {
  if (!hasTimedStep(items)) {
    const shown = dependencyOrder(items).filter((item) => scope.has(item.id))
    return shown.length === 0 ? [] : [{ heading: null, segments: toSegments(shown, parallelGroups(items, shown)) }]
  }
  const rank = (item: ChecklistItem): number => timeRank(item, now)
  const ranks = effectiveRanks(items, dependencyLayers(items), rank)
  const inherited = new Map(items.map((item, at) => [item.id, ranks[at]!]))
  const headingOf = (item: ChecklistItem): TimeGroup => timeGroupOf(inherited.get(item.id)!)
  const open = dependencyOrder(items, rank).filter((item) => item.status !== 'complete' && scope.has(item.id))
  const sections: ListSection[] = []
  for (const segment of toSegments(open, parallelGroups(items, open, headingOf))) {
    const heading = headingOf(segment.kind === 'row' ? segment.item : segment.items[0]!)
    const last = sections.at(-1)
    if (last?.heading === heading) last.segments.push(segment)
    else sections.push({ heading, segments: [segment] })
  }
  const complete = items.filter((item) => item.status === 'complete' && scope.has(item.id))
  if (complete.length > 0) sections.push({ heading: null, segments: complete.map((item): ListSegment => ({ kind: 'row', item })) })
  return sections
}

/**
 * The list for a view as groups, one per label in first-appearance order, "Other steps" last. Without a timed unfinished step
 * a group is one plain section in dependency order; otherwise its unfinished steps sort under time headings (each ranked by
 * the earliest of itself and what waits on it) and complete steps follow. A parallel group never crosses a heading, and an
 * empty group is dropped. `pinnedId` keeps one hidden step listed, for a reveal.
 */
export function listGroups(items: readonly ChecklistItem[], view: ChecklistView, showCompleted: boolean, now: number, pinnedId: string | null = null): ListGroup[] {
  const visible = new Set(visibleItems(items, view, showCompleted).map((item) => item.id))
  if (pinnedId !== null && view !== 'graph' && items.some((item) => item.id === pinnedId)) visible.add(pinnedId)
  return groupByLabel(items, items).flatMap(({ heading, items: members }): ListGroup[] => {
    const sections = scopeSections(items, new Set(members.filter((item) => visible.has(item.id)).map((item) => item.id)), now)
    return sections.length === 0 ? [] : [{ heading, sections }]
  })
}
