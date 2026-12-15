import { useSettingsStore } from '@/state'
import { usePersonalAgentSession } from '@/features/personal-agent/useAgentOrb'
import type { CharacterSizePlacement } from '../../../shared/ipc-avatar'
import { characterPlacementOn } from '../../../shared/characterPlacements'

const PLACEMENTS: readonly CharacterSizePlacement[] = ['corner', 'row', 'footer']

/** True for the Personal Agent's own Session while the placement's switch is on; the corner reads as on when an older settings file lacks the key. */
export function useCharacterAvailable(sessionId: string, placement: CharacterSizePlacement = 'corner'): boolean {
  const isPersonal = usePersonalAgentSession(sessionId) !== undefined
  const enabled = useSettingsStore((s) => characterPlacementOn(s.settings, placement))
  return isPersonal && enabled
}

/** True for the Personal Agent's own Session while any placement is on, so activity reports do not depend on one placement. */
export function useAnyCharacterPlacementOn(sessionId: string): boolean {
  const isPersonal = usePersonalAgentSession(sessionId) !== undefined
  const any = useSettingsStore((s) => PLACEMENTS.some((placement) => characterPlacementOn(s.settings, placement)))
  return isPersonal && any
}
