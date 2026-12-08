import { draftKey, selectOpenDrawer, useChecklistDraftsStore, type DrawerKind } from '@/state/checklist-drafts'

/** The row controls that open a drawer; each has its own DOM id so a close returns focus to the one that was used. */
export type DrawerTriggerName = 'chip' | 'bell' | 'schedule' | 'deps' | 'ask' | 'valueSet'

/** The DOM id of a row's drawer; item ids restart per checklist, but only one checklist's rows are mounted at a time. */
export const drawerId = (kind: DrawerKind, itemId: string): string => `checklist-drawer-${kind}-${itemId}`

export const drawerTriggerId = (name: DrawerTriggerName, itemId: string): string => `checklist-item-${name}-${itemId}`

// Ask / Value's "Needs a value" call to action reuses the `ask` control's DOM id, and Dependencies' "Waiting on" is part of the one `deps` control.
const KIND_TRIGGERS: Record<DrawerKind, readonly DrawerTriggerName[]> = {
  schedule: ['chip', 'bell', 'schedule'],
  askValue: ['ask', 'valueSet'],
  deps: ['deps']
}

/** Every control that can stand for a drawer kind on a row, in the order focus looks for one when the opening control is gone. */
export const drawerTriggerIds = (kind: DrawerKind, itemId: string): readonly string[] => KIND_TRIGGERS[kind].map((name) => drawerTriggerId(name, itemId))

const LABELS: Record<DrawerKind, string> = {
  schedule: 'Schedule and reminder for',
  deps: 'Dependencies for',
  askValue: 'Ask or provide a value for'
}

/** The region name a drawer announces: what it is, and which step it belongs to. */
export const drawerLabel = (kind: DrawerKind, itemText: string): string => `${LABELS[kind]} ${itemText}`

/** What a control needs to open its row's drawer and say so to assistive technology. */
export interface DrawerTrigger {
  id: string
  expanded: boolean
  /** Set only while the drawer is mounted, so it never points at nothing. */
  controls: string | undefined
  onOpen: () => void
}

interface DrawerTriggerInput {
  kind: DrawerKind
  name: DrawerTriggerName
  itemId: string
  /** The kind this row has open, or null. */
  openKind: DrawerKind | null
  /** Opens (or closes) `kind`, remembering `triggerId` for the focus return. */
  open: (kind: DrawerKind, triggerId: string) => void
}

/** One row control's trigger props; it reads as expanded only while its own kind is the row's open drawer. */
export function drawerTrigger({ kind, name, itemId, openKind, open }: DrawerTriggerInput): DrawerTrigger {
  const id = drawerTriggerId(name, itemId)
  const expanded = openKind === kind
  return { id, expanded, controls: expanded ? drawerId(kind, itemId) : undefined, onOpen: () => open(kind, id) }
}

/** The row's drawer triggers, one per control, all reading the one drawer this row has open. */
export function useRowDrawerTriggers(sessionId: string, checklistId: string, itemId: string): (kind: DrawerKind, name: DrawerTriggerName) => DrawerTrigger {
  const key = draftKey({ sessionId, checklistId, itemId })
  const openKind = useChecklistDraftsStore((state) => selectOpenDrawer(state, key)?.kind ?? null)
  return (kind, name) => drawerTrigger({ kind, name, itemId, openKind, open: (next, triggerId) => useChecklistDraftsStore.getState().openDrawer(key, next, triggerId) })
}
