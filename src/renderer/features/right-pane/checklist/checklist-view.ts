import { orderByTime, type TimeRun } from './checklist-time-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'

/** The list's items for a view: **To do** drops complete items; **All** and **Graph** keep every item (the graph ignores the filter). */
export function visibleItems(items: readonly ChecklistItem[], view: ChecklistView): readonly ChecklistItem[] {
  return view === 'todo' ? items.filter((item) => item.status !== 'complete') : items
}

/** Whether the item has no row in the list under this view, so revealing it first needs **All**. */
export function isHiddenByView(item: ChecklistItem, view: ChecklistView): boolean {
  return view === 'graph' || (view === 'todo' && item.status === 'complete')
}

/** The display order of the list for a view: the view filter first, then the time order (FR-653); the graph keeps stored order. */
export function orderedItems(items: readonly ChecklistItem[], view: ChecklistView, now: number): readonly ChecklistItem[] {
  const visible = visibleItems(items, view)
  return view === 'graph' ? visible : orderByTime(visible, now).flatMap((run) => run.items)
}

/** The headed runs of the list for a view (FR-654); a list with no timed step is one run without a heading. */
export function orderedRuns(items: readonly ChecklistItem[], view: ChecklistView, now: number): TimeRun[] {
  return orderByTime(visibleItems(items, view), now)
}
