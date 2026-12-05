import { dependencyOrder, parallelGroups } from '@/lib/dependency-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'
import { visibleItems } from './checklist-view'

export type ListSegment = { kind: 'row'; item: ChecklistItem } | { kind: 'group'; ids: readonly string[]; items: readonly ChecklistItem[] }

/** The shown rows in dependency order, with each run of steps that can run together as one group; layers are read over the whole checklist, so a filter never moves one. */
export function listSegments(items: readonly ChecklistItem[], view: ChecklistView): ListSegment[] {
  const shownIds = new Set(visibleItems(items, view).map((item) => item.id))
  const shown = dependencyOrder(items).filter((item) => shownIds.has(item.id))
  const groups = parallelGroups(items, shown)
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
