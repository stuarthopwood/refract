import { AgentOrb } from '@/features/personal-agent/AgentOrb'
import { useAgentOrb, usePersonalAgentSession } from '@/features/personal-agent/useAgentOrb'

/** The Personal Agent's live state mark at the head of the composer status line (#2061, FR-236); nothing for a Project Session or with the Composer switch off. */
export function ComposerOrb({ sessionId }: { sessionId: string }) {
  const orb = useAgentOrb(usePersonalAgentSession(sessionId), 'composer')
  return orb ? <AgentOrb state={orb} /> : null
}
