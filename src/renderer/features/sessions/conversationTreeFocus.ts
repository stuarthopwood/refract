import type { SessionSummary } from '../../../shared/ipc'

/** Archived Sessions and the Personal Agent have no nested Conversation list in v1. */
export function hasConversationList(session: Pick<SessionSummary, 'kind' | 'archivedAt'>): boolean {
  return session.kind === 'project' && !session.archivedAt
}
