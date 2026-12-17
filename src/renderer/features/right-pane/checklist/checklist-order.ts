import { dependencyLayers, dependencyOrder, effectiveRanks, parallelGroups, type ParallelGroup } from '@/lib/dependency-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { groupByLabel } from './checklist-groups'
import { hasTimedStep, timeGroupOf, timeRank, type TimeGroup } from './checklist-time-order'
import { visibleItems } from './checklist-view'

export type ListSegment = { kind: 'row'; item: ChecklistItem } | { kind: 'group'; ids: readonly string[]; items: readonly ChecklistItem[] }

/** A run of segments under one time heading inside one checklist group; `heading` is null for the plain list and for the complete steps below the groups, `group` is null when no step has a label. */
export interface ListSection {
  group: string | null
  heading: TimeGroup | null
  segments: ListSegment[]
}

/** The sections of one checklist group, in order: the group heading is shown once above them. */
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
function scopeSections(items: readonly ChecklistItem[], scope: ReadonlySet<string>, group: string | null, now: number): ListSection[] {
  if (!hasTimedStep(items)) {
    const shown = dependencyOrder(items).filter((item) => scope.has(item.id))
    return shown.length === 0 ? [] : [{ group, heading: null, segments: toSegments(shown, parallelGroups(items, shown)) }]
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
    else sections.push({ group, heading, segments: [segment] })
  }
  const complete = items.filter((item) => item.status === 'complete' && scope.has(item.id))
  if (complete.length > 0) sections.push({ group, heading: null, segments: complete.map((item): ListSegment => ({ kind: 'row', item })) })
  return sections
}

/**
 * The list for a view as sections, one run per checklist group in order of first appearance, "Other steps" last. With no timed
 * unfinished step each group is one plain section in dependency order. Otherwise a group's unfinished steps sort by due instant
 * under their time heading, a step taking the earliest rank among itself and everything that waits on it; complete steps
 * (shown by **All** or **Mine** with `showCompleted`) follow in stored order. A parallel group never crosses a time or a group
 * heading. `pinnedId` keeps one step listed that the view would hide, for a reveal. The stored order is never touched.
 */
export function listSections(items: readonly ChecklistItem[], view: ChecklistView, showCompleted: boolean, now: number, pinnedId: string | null = null): ListSection[] {
  const visible = new Set(visibleItems(items, view, showCompleted).map((item) => item.id))
  if (pinnedId !== null && view !== 'graph' && items.some((item) => item.id === pinnedId)) visible.add(pinnedId)
  return groupByLabel(items, items).flatMap(({ heading, items: members }) =>
    scopeSections(items, new Set(members.filter((item) => visible.has(item.id)).map((item) => item.id)), heading, now)
  )
}

/** Folds consecutive sections of one group under a single group heading. */
export function groupSections(sections: readonly ListSection[]): ListGroup[] {
  const groups: ListGroup[] = []
  for (const section of sections) {
    const last = groups.at(-1)
    if (last?.heading === section.group) last.sections.push(section)
    else groups.push({ heading: section.group, sections: [section] })
  }
  return groups
}
