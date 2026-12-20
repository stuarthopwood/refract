import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChecklistView } from '../../../../shared/checklistView'

interface Pin {
  sessionId: string | null
  checklistId: string
  itemId: string
}

/** What the panel reads from the pin: the one step to list although it is hidden, and the call that sets it. */
export interface RevealPin {
  pinnedId: string | null
  pin: (itemId: string) => void
}

/**
 * The one completed step a reveal lists although Show completed is off. It counts only while the view is All, and it ends when
 * the view moves away from All (by tab or by a settings broadcast) or the toggle changes; moving *to* All is what the reveal asks for.
 */
export function useRevealPin(sessionId: string | null, checklistId: string | undefined, view: ChecklistView, showCompleted: boolean): RevealPin {
  const [pinned, setPinned] = useState<Pin | null>(null)
  const seen = useRef({ view, showCompleted })
  useEffect(() => {
    const before = seen.current
    seen.current = { view, showCompleted }
    if (before.showCompleted !== showCompleted || (before.view !== view && view !== 'all')) setPinned(null)
  }, [view, showCompleted])
  const pin = useCallback(
    (itemId: string) => {
      if (checklistId !== undefined) setPinned({ sessionId, checklistId, itemId })
    },
    [sessionId, checklistId]
  )
  const live = view === 'all' && !showCompleted && pinned !== null && pinned.sessionId === sessionId && pinned.checklistId === checklistId
  return { pinnedId: live ? pinned.itemId : null, pin }
}
