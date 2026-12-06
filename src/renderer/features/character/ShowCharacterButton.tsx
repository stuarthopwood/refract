import { Button } from '@/components/ui/button'
import { setCharacterHidden, useCharacterHidden } from './characterHidden'
import { useCharacterAvailable } from './useCharacterAvailable'

/** The way back after Hide character: beside the orb in the composer status line; nothing while the character shows. */
export function ShowCharacterButton({ sessionId }: { sessionId: string }) {
  const available = useCharacterAvailable(sessionId)
  const hidden = useCharacterHidden(sessionId)
  if (!available || !hidden) return null
  return (
    <Button type="button" variant="ghost" size="xs" onClick={() => setCharacterHidden(sessionId, false)}>
      Show character
    </Button>
  )
}
