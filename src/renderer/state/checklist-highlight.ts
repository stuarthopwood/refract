import { create } from 'zustand'
import { highlightFor, type DependencyNode } from '../features/right-pane/checklist/checklist-dependencies'

/** How a row relates to the hovered or focused one: the hovered row waits on it (`blocks`) or it waits on the hovered row (`depends on`). */
export type HighlightRelation = 'blocks' | 'depends on'

/** What a highlighted row's label names: the hovered item and how this row relates to it. */
export interface RowHighlight {
  relation: HighlightRelation
  of: string
}

interface HighlightState {
  /** Item id to its relation to the hovered row. A row selects only its own entry, so the rest do not re-render. */
  rows: Record<string, RowHighlight>
  show: (items: readonly DependencyNode[], itemId: string) => void
  clear: () => void
}

const NONE: Record<string, RowHighlight> = {}

/** The rows to mark while `itemId` is hovered or focused, keyed by item id. */
export function highlightRows(items: readonly DependencyNode[], itemId: string): Record<string, RowHighlight> {
  const { dependsOn, blocks } = highlightFor(items, itemId)
  const rows: Record<string, RowHighlight> = {}
  for (const id of dependsOn) rows[id] = { relation: 'blocks', of: itemId }
  for (const id of blocks) rows[id] = { relation: 'depends on', of: itemId }
  return Object.keys(rows).length === 0 ? NONE : rows
}

export const useChecklistHighlightStore = create<HighlightState>((set) => ({
  rows: NONE,
  show: (items, itemId) => set({ rows: highlightRows(items, itemId) }),
  clear: () => set((state) => (state.rows === NONE ? state : { rows: NONE }))
}))

/** The label for one row, or undefined when it is not related to the hovered row. */
export const selectRowHighlight = (state: Pick<HighlightState, 'rows'>, itemId: string): RowHighlight | undefined => state.rows[itemId]

/** The pointer left a row: its neighbours stay marked while keyboard focus is still inside it, so a hover never cancels a focus highlight. */
export function clearHighlightUnlessFocusWithin(row: Pick<Node, 'contains'>, active: Node | null): void {
  if (!row.contains(active)) useChecklistHighlightStore.getState().clear()
}
