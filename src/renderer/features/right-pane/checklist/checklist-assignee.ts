import type { AgentPersona } from '../../../../shared/agentPersonas'
import { agentDisplay } from '../../subagents/viewModel/agentDisplay'

/** What a step shows for a Manager that was archived or deleted; the Director can reassign it. */
export const ENDED_MANAGER_LABEL = 'Ended Manager'

interface AssigneeSession {
  id: string
  name: string
  persona?: AgentPersona | null
  archivedAt?: string | null
}

/** The Manager's name for a step's `assignee`: its persona name, else its Session name, else "Ended Manager" when the Session is archived or gone. */
export function assigneeLabel(assignee: string, sessions: readonly AssigneeSession[]): string {
  const session = sessions.find((candidate) => candidate.id === assignee)
  if (session === undefined || session.archivedAt) return ENDED_MANAGER_LABEL
  return agentDisplay(session, session.name).displayName
}
