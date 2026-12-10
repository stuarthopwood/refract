import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { claimControlFocus, focusComposer, requestControlFocus } from './characterFocus'
import { setCharacterHidden, useCharacterHidden } from './characterHidden'
import { useCharacterAvailable } from './useCharacterAvailable'

/** How long Show waits for the corner to remount (its state reloads over IPC) before it gives up on focus. */
const HIDE_BUTTON_WAIT_MS = 2000

/** The way back after Hide character: beside the orb in the composer status line; nothing while the character shows. */
export function ShowCharacterButton({ sessionId }: { sessionId: string }) {
  const available = useCharacterAvailable(sessionId)
  const hidden = useCharacterHidden(sessionId)
  const visible = available && hidden
  const buttonRef = useRef<HTMLButtonElement>(null)
  // Hide just unmounted the button that had focus; this one takes it.
  useEffect(() => {
    if (visible && claimControlFocus(sessionId, 'show')) buttonRef.current?.focus()
  }, [visible, sessionId])
  if (!visible) return null
  return (
    <Button
      ref={buttonRef}
      className="show-character-button"
      type="button"
      variant="ghost"
      size="xs"
      aria-label="Show character, Personal Agent"
      onClick={() => {
        setCharacterHidden(sessionId, false)
        requestControlFocus(sessionId, 'hide', HIDE_BUTTON_WAIT_MS, () => focusComposer(sessionId))
      }}
    >
      Show character
    </Button>
  )
}
