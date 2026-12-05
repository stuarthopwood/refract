import type { ChecklistItem } from '../../../../shared/checklist'
import type { ChecklistView } from '../../../../shared/checklistView'

/** The list's items for a view: **To do** drops complete items; **Mine** keeps the steps owned by you or either of you, whatever their status; **All** and **Graph** keep every item (the graph ignores the filter). */
export function visibleItems(items: readonly ChecklistItem[], view: ChecklistView): readonly ChecklistItem[] {
  if (view === 'todo') return items.filter((item) => item.status !== 'complete')
  if (view === 'mine') return items.filter((item) => item.owner !== 'agent')
  return items
}

/** Whether the item has no row in the list under this view, so revealing it first needs **All**. */
export function isHiddenByView(item: ChecklistItem, view: ChecklistView): boolean {
  return view === 'graph' || (view === 'todo' && item.status === 'complete') || (view === 'mine' && item.owner === 'agent')
}
