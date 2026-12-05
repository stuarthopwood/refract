// The one place an agent's shown name is built (FR-751): the persona's display name and title when it has one, else its own name.
// The view model and the surfaces that still read a raw summary (the hover card, the panel rows) call this, so they cannot disagree.
import type { AgentPersona } from '../../../../shared/agentPersonas'

export interface AgentDisplay {
  displayName: string
  title?: string
  ompId?: string
}

export function agentDisplay(agent: { persona?: AgentPersona | null; ompId?: string }, name: string): AgentDisplay {
  const { persona, ompId } = agent
  return {
    displayName: persona?.displayName ?? name,
    ...(persona ? { title: persona.title } : {}),
    ...(ompId ? { ompId } : {})
  }
}
