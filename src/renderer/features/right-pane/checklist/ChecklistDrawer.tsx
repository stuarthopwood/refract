import { XIcon } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { IconButton } from '@/components/IconButton'

const DRAWER_SLOT = '[data-slot="checklist-drawer"]'
const ROW = '[data-checklist-item]'
const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'

const NOT_ROVING = ':not([tabindex="-1"])'
// A roving-tabindex radio that is not checked is excluded: focusing it would select it (WCAG 3.2.1).
const OPEN_FOCUS = ['button:not(:disabled)', 'input:not(:disabled)', 'select:not(:disabled)', 'textarea:not(:disabled)', 'a[href]', '[tabindex]'].map((part) => `${part}${NOT_ROVING}`).join(', ')
const CHECKED_RADIO = '[role="radio"][aria-checked="true"]'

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

/** A callback ref, so it runs once when the drawer mounts and not on later renders. */
export const focusFirstControl = (drawer: { querySelector: (selector: string) => FocusableLike | null } | null): void => {
  const target = drawer?.querySelector(CHECKED_RADIO) ?? drawer?.querySelector(OPEN_FOCUS)
  target?.focus()
}

export interface ChecklistDrawerProps {
  id: string
  /** Names the region for assistive technology. */
  label: string
  /** The DOM id of the control that opened the drawer, which gets focus back on close. */
  triggerId: string
  /** Every control that can stand for this drawer's kind, tried in order when `triggerId` is no longer mounted (the rail swaps controls after a save). */
  fallbackTriggerIds: readonly string[]
  /** Move focus into the drawer when it opens, so Escape works without tabbing in. A drawer whose own content takes focus (the composer) sets this to false. */
  focusOnOpen?: boolean
  onClose: () => void
  children: ReactNode
}

/** The shell every per-row drawer shares: a labelled region with a Close button and Escape, both returning focus to the trigger. */
export function ChecklistDrawer({ id, label, triggerId, fallbackTriggerIds, focusOnOpen = true, onClose, children }: ChecklistDrawerProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // A control inside that used Escape itself (a picker, a field) has already handled it.
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    dismissDrawer(event.currentTarget, triggerId, fallbackTriggerIds, onClose)
  }
  return (
    <div
      id={id}
      role="region"
      aria-label={label}
      data-slot="checklist-drawer"
      ref={focusOnOpen ? focusFirstControl : undefined}
      className="flex items-start gap-2 border-t border-divider pt-2"
      onKeyDown={onKeyDown}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <IconButton label="Close" shortcut={['Esc']} onClick={(event) => dismissDrawer(event.currentTarget, triggerId, fallbackTriggerIds, onClose)}>
        <XIcon aria-hidden />
      </IconButton>
    </div>
  )
}
