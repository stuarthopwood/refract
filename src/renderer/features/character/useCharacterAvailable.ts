import { useSettingsStore } from '@/state'
import { usePersonalAgentSession } from '@/features/personal-agent/useAgentOrb'

/** True for the Personal Agent's own Session while "Show character" is on; an older settings file lacks the key and reads as on. */
export function useCharacterAvailable(sessionId: string): boolean {
  const isPersonal = usePersonalAgentSession(sessionId) !== undefined
  const enabled = useSettingsStore((s) => s.settings.personalAgentCharacter ?? true)
  return isPersonal && enabled
}
