import { useTranscriptStore } from '@/state'
import { AgentOrb } from '@/features/personal-agent/AgentOrb'
import { useAgentOrb, usePersonalAgentSession } from '@/features/personal-agent/useAgentOrb'

/** The Personal Agent's orb above its newest reply (#2061, FR-236); older replies stay plain so a long transcript never shows a column of orbs. Renders nothing for a Project Session or with the Chat switch off. */
export function AssistantMessageOrb({ itemId, sessionId }: { itemId: string; sessionId: string | null }) {
  const session = usePersonalAgentSession(sessionId)
  const orb = useAgentOrb(session, 'chat')
  const isNewestReply = useTranscriptStore((s) => {
    const items = sessionId && session ? s.bySession[sessionId]?.items : undefined
    if (!items) return false
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!
      if (item.kind === 'assistant-text') return item.id === itemId
    }
    return false
  })
  if (!orb || !isNewestReply) return null
  return <AgentOrb state={orb} className="mb-1" />
}
