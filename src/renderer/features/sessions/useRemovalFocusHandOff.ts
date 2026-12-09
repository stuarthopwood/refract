import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import { documentRemovalFocusEnv, handOffFocusAfterRemoval, rowHeldFocus } from './sessionRemovalFocus'

/**
 * A Session row that unmounts while focus is inside it (a delete or archive from the kebab menu or the popover
 * leaves it there) would drop focus on the page body. The cleanup runs before the row leaves the DOM, so the
 * neighbour is still readable. `enabled` is false for rows whose surface restores focus itself.
 */
export function useRemovalFocusHandOff(sessionId: string, rowRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useLayoutEffect(
    () => () => {
      if (enabled && rowHeldFocus(document.activeElement, rowRef.current)) {
        handOffFocusAfterRemoval(sessionId, documentRemovalFocusEnv)
      }
    },
    [sessionId, rowRef, enabled]
  )
}
