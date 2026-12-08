import { XIcon } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { IconButton } from '@/components/IconButton'

const DRAWER_SLOT = '[data-slot="checklist-drawer"]'
const ROW = '[data-checklist-item]'
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'

interface FocusableLike {
  focus: () => void
}

interface DrawerPartLike {
  ownerDocument: { getElementById: (id: string) => FocusableLike | null }
  closest: (selector: string) => RowLike | null
}

interface RowLike extends FocusableLike {
  contains: (other: unknown) => boolean
  querySelectorAll: (selector: string) => Iterable<FocusableLike>
  setAttribute: (name: string, value: string) => void
}

/** Focus goes to the control that opened the drawer; if it is gone, to the control now standing for the same drawer, then the first other control in the row, then the row itself, so it never lands on `<body>`. */
export const returnFocusFromDrawer = (from: DrawerPartLike, triggerId: string, fallbackTriggerIds: readonly string[]): void => {
  for (const id of [triggerId, ...fallbackTriggerIds]) {
    const trigger = from.ownerDocument.getElementById(id)
    if (trigger === null) continue
    trigger.focus()
    return
  }
  const drawer = from.closest(DRAWER_SLOT)
  const row = from.closest(ROW)
  if (row === null) return
  for (const control of row.querySelectorAll(FOCUSABLE)) {
    if (drawer?.contains(control)) continue
    control.focus()
    return
  }
  row.setAttribute('tabindex', '-1')
  row.focus()
}

/** Closes the drawer after moving focus out of it, because it unmounts and focus would otherwise fall to `<body>`. */
export const dismissDrawer = (from: DrawerPartLike, triggerId: string, fallbackTriggerIds: readonly string[], onClose: () => void): void => {
  returnFocusFromDrawer(from, triggerId, fallbackTriggerIds)
  onClose()
}

export interface ChecklistDrawerProps {
  id: string
  /** Names the region for assistive technology. */
  label: string
  /** The DOM id of the control that opened the drawer, which gets focus back on close. */
  triggerId: string
  /** Every control that can stand for this drawer's kind, tried in order when `triggerId` is no longer mounted (the rail swaps controls after a save). */
  fallbackTriggerIds: readonly string[]
  onClose: () => void
  children: ReactNode
}

/** The shell every per-row drawer shares: a labelled region with a Close button and Escape, both returning focus to the trigger. */
export function ChecklistDrawer({ id, label, triggerId, fallbackTriggerIds, onClose, children }: ChecklistDrawerProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    dismissDrawer(event.currentTarget, triggerId, fallbackTriggerIds, onClose)
  }
  return (
    <div id={id} role="region" aria-label={label} data-slot="checklist-drawer" className="flex items-start gap-2" onKeyDown={onKeyDown}>
      <div className="min-w-0 flex-1">{children}</div>
      <IconButton label="Close" shortcut={['Esc']} onClick={(event) => dismissDrawer(event.currentTarget, triggerId, fallbackTriggerIds, onClose)}>
        <XIcon aria-hidden />
      </IconButton>
    </div>
  )
}
