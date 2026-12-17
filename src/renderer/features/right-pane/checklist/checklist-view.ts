import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'

/**
 * The list's items for a view: **To do** drops complete items; **Mine** keeps the steps owned by you or either of you and **All** keeps every step,
 * both dropping complete ones unless `showCompleted`; **Graph** keeps every item (the graph ignores the filter).
 */
export function visibleItems(items: readonly ChecklistItem[], view: ChecklistView, showCompleted: boolean): readonly ChecklistItem[] {
  if (view === 'graph') return items
  return items.filter((item) => !isHiddenByView(item, view, showCompleted))
}

/** Whether the item has no row in the list under this view, so revealing it first needs **All** with completed steps shown. */
export function isHiddenByView(item: ChecklistItem, view: ChecklistView, showCompleted: boolean): boolean {
  if (view === 'graph') return true
  if (item.status === 'complete' && (view === 'todo' || !showCompleted)) return true
  return view === 'mine' && item.owner === 'agent'
}
