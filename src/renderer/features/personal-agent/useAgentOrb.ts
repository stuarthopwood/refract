import { useSessionsStore, useSettingsStore, useTranscriptStore } from '@/state'
import type { PersonalAgentOrbPlacement as AgentOrbPlacement, Settings } from '../../../shared/model'
import type { SessionSummary } from '../../../shared/ipc'
import { agentOrbState, type AgentOrbState } from './agentOrbState'

export const ORB_SETTING_KEY = {
  chat: 'personalAgentOrbChat',
  composer: 'personalAgentOrbComposer',
  row: 'personalAgentOrbRow'
} as const satisfies Record<AgentOrbPlacement, keyof Settings>

/** An older settings file lacks the keys, and a missing key reads as on (FR-237). */
export function orbPlacementEnabled(settings: Pick<Settings, (typeof ORB_SETTING_KEY)[AgentOrbPlacement]>, placement: AgentOrbPlacement): boolean {
  return settings[ORB_SETTING_KEY[placement]] ?? true
}

type OrbSession = Pick<SessionSummary, 'id' | 'kind' | 'status'>

/** The orb state for one placement, or null when the Session is not the Personal Agent or its switch is off. */
export function useAgentOrb(session: OrbSession | undefined, placement: AgentOrbPlacement): AgentOrbState | null {
  const enabled = useSettingsStore((s) => orbPlacementEnabled(s.settings, placement))
  const isPersonal = session?.kind === 'personal'
  const sessionId = session?.id
  // Only the Personal Agent reads its transcript, so a Project Session row never re-renders on a stream patch.
  const latestKind = useTranscriptStore((s) => {
    if (!isPersonal || !sessionId) return undefined
    const items = s.bySession[sessionId]?.items
    return items?.[items.length - 1]?.kind
  })
  if (!session || !isPersonal || !enabled) return null
  return agentOrbState({ status: session.status, thinking: latestKind === 'thinking', turnError: latestKind === 'turn-error' })
}

/** The Personal Agent's own Session from the list; null for a Project Session or a missing one. */
export function usePersonalAgentSession(sessionId: string | null): OrbSession | undefined {
  return useSessionsStore((s) => {
    const found = sessionId ? s.sessions.find((x) => x.id === sessionId) : undefined
    return found?.kind === 'personal' ? found : undefined
  })
}
