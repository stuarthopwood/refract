import { useSessionsStore, useSettingsStore } from '@/state'
import { AgentCharacter } from '@/features/character/AgentCharacter'
import { sizeToPx, slotSizePx } from '@/features/character/characterSize'
import { useCharacterAvailable } from '@/features/character/useCharacterAvailable'
import { useSlotWidth } from '@/features/character/useSlotWidth'
import { characterSizeIn } from '../../../shared/characterPlacements'

interface CharacterSlotProps {
  placement: 'row' | 'footer'
}

/**
 * A Session list slot for the Personal Agent's character. It renders nothing, and so reserves no height, unless the
 * Personal Agent Session exists and the placement's switch is on. The character shrinks to the largest step that fits the slot.
 */
export function CharacterSlot({ placement }: CharacterSlotProps) {
  const sessionId = useSessionsStore((state) => state.sessions.find((session) => session.kind === 'personal')?.id)
  const available = useCharacterAvailable(sessionId ?? '', placement)
  const chosenPx = useSettingsStore((state) => sizeToPx(characterSizeIn(state.settings, placement)))
  const { ref, width } = useSlotWidth()
  if (!sessionId || !available) return null
  return (
    <div ref={ref} data-character-slot={placement} className="flex w-full min-w-0 justify-center">
      <AgentCharacter sessionId={sessionId} placement={placement} sizePx={slotSizePx(chosenPx, width)} className="my-1" />
    </div>
  )
}
