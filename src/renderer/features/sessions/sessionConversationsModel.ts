import type { SessionSummary } from '../../../shared/ipc'
import type { ConversationInfo } from '../../../shared/model'
import { hasConversationList } from './conversationTreeFocus'
import { fileAfterDelete } from './SessionConversationListView'

/** The History button's accessible name: the count joins it once it is known. */
export function conversationsLabel(count: number | null): string {
  return count === null ? 'Conversations' : `Conversations (${count})`
}

/** While the list is open and loaded its own read is the freshest count; otherwise the last known one stands. */
export function shownConversationCount(input: {
  open: boolean
  loading: boolean
  error: string | null
  listLength: number
  count: number | null
}): number | null {
  return input.open && !input.loading && !input.error ? input.listLength : input.count
}

/** Why no Conversation can be opened or started right now; a stopped Session is as idle as an idle one. */
export function conversationsBlockedReason(input: { idle: boolean; opening: boolean; switching: boolean }): string | null {
  if (!input.idle) return 'The agent is working'
  if (input.opening) return 'The Session is starting'
  if (input.switching) return 'Switching conversation…'
  return null
}

/** Newest first, without touching the input. */
export function sortNewestFirst(conversations: readonly ConversationInfo[]): ConversationInfo[] {
  return [...conversations].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Runs a switch with the in-flight flag raised; a successful one closes the popover and selects the Session. */
export async function runSwitch(
  action: () => Promise<boolean>,
  hooks: { setSwitching(switching: boolean): void; close(): void; onSelect(): void }
): Promise<void> {
  hooks.setSwitching(true)
  try {
    if (await action()) {
      hooks.close()
      hooks.onSelect()
    }
  } finally {
    hooks.setSwitching(false)
  }
}

export type DeleteFocus = { file: string | null }

/**
 * Where focus goes after a delete: null leaves it alone (the user moved on), a file is the visible row that took the
 * deleted row's place, and `{ file: null }` means the History button because no row is left.
 */
export function focusAfterDelete(input: {
  visibleFiles: readonly string[]
  deleted: string
  focusWasOnRowOrLost: boolean
}): DeleteFocus | null {
  if (!input.focusWasOnRowOrLost) return null
  return { file: fileAfterDelete(input.visibleFiles, input.deleted) }
}

/** The Archived, Personal Agent and deleting rows have no History button. */
export function showsConversationsButton(session: Pick<SessionSummary, 'kind' | 'archivedAt'>, deleting: boolean): boolean {
  return !deleting && hasConversationList(session)
}

/** True only on the store update that adds the Session to the deleting set while its popover is open: that unmounts the popover with its focus. */
export function deleteStartedUnderOpenPopover(input: {
  deleting: ReadonlySet<string>
  prevDeleting: ReadonlySet<string>
  sessionId: string
  open: boolean
}): boolean {
  return input.open && input.deleting.has(input.sessionId) && !input.prevDeleting.has(input.sessionId)
}
