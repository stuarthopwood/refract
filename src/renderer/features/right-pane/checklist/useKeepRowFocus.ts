import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react'

const FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'

interface HeldFocus {
  checklistId: string
  itemId: string
  /** Which of the row's focusable controls had focus. */
  index: number
}

/** The row whose control holds focus, so a regrouping that remounts it can hand focus back; item ids restart per checklist, so the checklist id is part of the key. */
export function useKeepRowFocus(listRef: RefObject<HTMLElement | null>, checklistId: string, layout: unknown) {
  const held = useRef<HeldFocus | null>(null)

  useLayoutEffect(() => {
    const target = held.current
    if (target === null || target.checklistId !== checklistId) return
    const rows = [...(listRef.current?.querySelectorAll('[data-checklist-item]') ?? [])]
    const row = rows.find((el) => el.getAttribute('data-checklist-item') === target.itemId)
    if (row === undefined || row.contains(row.ownerDocument.activeElement)) return
    const controls = row.querySelectorAll<HTMLElement>(FOCUSABLE)
    ;(controls[target.index] ?? controls[0])?.focus()
  }, [layout, checklistId, listRef])

  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const row = (event.target as Element).closest('[data-checklist-item]')
      const itemId = row?.getAttribute('data-checklist-item') ?? null
      const index = row === null || row === undefined ? -1 : [...row.querySelectorAll(FOCUSABLE)].indexOf(event.target)
      held.current = itemId === null || index < 0 ? null : { checklistId, itemId, index }
    },
    // An unmounted element reports a blur too; only a blur from a still-mounted one means focus really left.
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.target.isConnected) held.current = null
    }
  }
}
