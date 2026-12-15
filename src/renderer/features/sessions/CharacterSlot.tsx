import { useSessionsStore, useSettingsStore } from '@/state'
import { AgentCharacter } from '@/features/character/AgentCharacter'
import { sizeToPx, slotSizePx } from '@/features/character/characterSize'
import { useCharacterAvailable } from '@/features/character/useCharacterAvailable'
import { useSlotBudget } from '@/features/character/useSlotBudget'
import { characterSizeIn } from '../../../shared/characterPlacements'

interface CharacterSlotProps {
  placement: 'row' | 'footer'
}

// Spacing sits on the character, not on the slot or its parent, so an empty slot adds no gap.
const CHARACTER_SPACING: Record<CharacterSlotProps['placement'], string> = { row: '', footer: 'mb-2' }
// The footer's gap (mb-2 = 8 px) counts against its height budget so character plus gap stays within the share.
const SPACING_PX: Record<CharacterSlotProps['placement'], number> = { row: 0, footer: 8 }

/** The height the character itself may take: the placement's budget less its spacing. */
export function slotMaxHeight(budget: number, placement: CharacterSlotProps['placement']): number {
  return budget - SPACING_PX[placement]
}

/**
 * A Session list slot for the Personal Agent's character. It renders nothing unless the Personal Agent Session exists
 * and the placement's switch is on. The slot element stays mounted, empty and zero-height, so it keeps measuring while
 * the manifest loads or the character is too big to fit; the character takes the largest step within the slot's width
 * and its share of the list's height, and is not drawn below 32 px.
 */
export function CharacterSlot({ placement }: CharacterSlotProps) {
  const sessionId = useSessionsStore((state) => state.sessions.find((session) => session.kind === 'personal')?.id)
  const available = useCharacterAvailable(sessionId ?? '', placement)
  const chosenPx = useSettingsStore((state) => sizeToPx(characterSizeIn(state.settings, placement)))
  const { ref, budget } = useSlotBudget()
  if (!sessionId || !available) return null
  const sizePx = slotSizePx(chosenPx, budget && { width: budget.width, maxHeight: slotMaxHeight(budget.maxHeight, placement) })
  return (
    <div ref={ref} data-character-slot={placement} className="flex w-full min-w-0 justify-center">
      {sizePx > 0 && <AgentCharacter sessionId={sessionId} placement={placement} sizePx={sizePx} className={CHARACTER_SPACING[placement]} />}
    </div>
  )
}
