import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import { documentRemovalFocusEnv, handOffFocusAfterRemoval, openButtonHeldFocus } from './sessionRemovalFocus'

/**
 * A Session row that unmounts while its open button holds focus (a delete or archive from the popover leaves it
 * there) would drop focus on the page body. The cleanup runs before the row leaves the DOM, so the neighbour is
 * still readable.
 */
export function useRemovalFocusHandOff(sessionId: string, openButtonRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(
    () => () => {
      if (openButtonHeldFocus(document.activeElement, openButtonRef.current)) {
        handOffFocusAfterRemoval(sessionId, documentRemovalFocusEnv)
      }
    },
    [sessionId, openButtonRef]
  )
}
