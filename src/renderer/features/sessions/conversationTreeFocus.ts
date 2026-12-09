import type { SessionSummary } from '../../../shared/ipc'

// DOM ids and focus lookups for a Session's Conversation list.

export function conversationGroupId(sessionId: string): string {
  return `${sessionId}-conversations`
}

/** Archived Sessions and the Personal Agent have no nested Conversation list in v1. */
export function hasConversationList(session: Pick<SessionSummary, 'kind' | 'archivedAt'>): boolean {
  return session.kind === 'project' && !session.archivedAt
}

/** Focuses a Session's open button, the fallback when a Conversation control unmounts. */
export function focusSessionOpenButton(sessionId: string): void {
  document.querySelector<HTMLElement>(`[data-session-open="${CSS.escape(sessionId)}"]`)?.focus()
}
