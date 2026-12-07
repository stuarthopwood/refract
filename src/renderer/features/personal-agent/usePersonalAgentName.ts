import { useSessionsStore } from '@/state'
import type { SessionSummary } from '../../../shared/ipc'
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../../shared/personal-agent-name'

/** The Personal Agent's name from a Session list: its Session `name`, or the default before the Session exists. */
export function personalAgentNameOf(sessions: readonly Pick<SessionSummary, 'kind' | 'name'>[]): string {
  return sessions.find((session) => session.kind === 'personal')?.name || DEFAULT_PERSONAL_AGENT_NAME
}

/** The live Personal Agent name; every surface that means the agent itself reads it so a rename shows at once. */
export function usePersonalAgentName(): string {
  return useSessionsStore((state) => personalAgentNameOf(state.sessions))
}
