import type { SessionSummary } from '../../../shared/ipc'
import type { ConversationInfo } from '../../../shared/model'
import { hasConversationList } from './conversationTreeFocus'
import { capConversations, fileAfterDelete } from './SessionConversationListView'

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

/**
 * Focus counts as "on the deleted row" when it is on the row, lost to the body, still inside the delete dialog (a
 * delete that lands while its exit animation runs must still move focus on instead of closing the popover), or on the
 * panel itself: `dialogCloseFocus` parks focus there while the delete runs, so it is lost in all but name.
 */
export function focusIsOnRowOrLost(input: {
  rowPresent: boolean
  activeInRow: boolean
  activeIsBody: boolean
  activeInDeleteDialog: boolean
  activeIsPanel: boolean
}): boolean {
  return input.rowPresent && (input.activeInRow || input.activeIsBody || input.activeInDeleteDialog || input.activeIsPanel)
}

/**
 * The row to hand focus back to after `failedFile`'s delete failed, or null to leave focus alone. Scoped to that file:
 * focus on another row, or in a delete dialog asking about another Conversation, means the user has moved on (e.g. asked
 * to delete another one), so a late failure of this one must not pull it back out of that modal.
 */
export function failureFocusTarget(input: {
  failedFile: string
  rowPresent: boolean
  activeRowFile: string | null
  activeIsBody: boolean
  /** The Conversation the focused delete dialog asks about, or null when focus is not in one. */
  activeDialogFile: string | null
  activeIsPanel: boolean
}): string | null {
  const { failedFile, activeRowFile, activeDialogFile, ...rest } = input
  const lost = focusIsOnRowOrLost({ ...rest, activeInRow: activeRowFile === failedFile, activeInDeleteDialog: activeDialogFile === failedFile })
  return lost ? failedFile : null
}

/** The focus plan for a removal, from the list as it is NOW: an earlier overlapping delete is already gone from it. */
export function planFocusAtRemoval(
  live: { conversations: readonly ConversationInfo[]; showAll: boolean },
  deleted: string,
  focusWasOnRowOrLost: boolean
): DeleteFocus | null {
  const visibleFiles = capConversations(live.conversations, live.showAll).visible.map((conversation) => conversation.file)
  return focusAfterDelete({ visibleFiles, deleted, focusWasOnRowOrLost })
}

export type DialogCloseFocus = 'asked-delete-button' | 'keep' | 'panel' | 'rescue'

/**
 * Where focus goes when the delete dialog closes. Cancel and a refusal return to the asked row's delete button (the
 * dialog opens from a state flag, so Radix has no trigger to give it back to). A confirm leaves it for the removal or
 * the failure to place, but the removal may be in flight: then focus that the dialog's close dropped goes to the panel
 * (so Escape and Tab still work from inside it, never from <body>); otherwise a panel that lost focus is rescued.
 */
export function dialogCloseFocus(input: { askedButtonUsable: boolean; deleteInFlight: boolean; focusInPanel: boolean }): DialogCloseFocus {
  if (input.askedButtonUsable) return 'asked-delete-button'
  if (input.focusInPanel) return 'keep'
  return input.deleteInFlight ? 'panel' : 'rescue'
}

/** After a successful switch focus follows the user into the chat when its pane is there; otherwise Radix returns it to the History button. */
export function focusAfterSwitch(input: { switched: boolean; chatFocusable: boolean }): 'chat' | 'history-button' {
  return input.switched && input.chatFocusable ? 'chat' : 'history-button'
}

/** The failure line: the Conversation's title says which delete failed, because the line outlives the dialog that named it. */
export function deleteFailureText(title: string | null, message: string): string {
  return title === null ? message : `Could not delete “${title}”: ${message}`
}

/** The delete's own reports: they fire from its success and failure branches, so they survive the popover closing mid-delete. */
export function conversationDeleteReports(hooks: {
  notifyError(message: string): void
  notifyFreed(message: string): void
  /** Focus goes back to the failed row's delete button, but only when the user has not moved on from that row. */
  restoreFocus(file: string): void
  /** While the panel is mounted its own alert announces the failure, so a second announcement would repeat it. */
  panelMounted(): boolean
  titleOf(file: string): string | null
}): { onFailure(message: string, file: string): void; onFreed(message: string): void } {
  return {
    onFailure: (message, file) => {
      if (!hooks.panelMounted()) hooks.notifyError(deleteFailureText(hooks.titleOf(file), message))
      hooks.restoreFocus(file)
    },
    onFreed: hooks.notifyFreed
  }
}

/** What an unmounting popover does: only an open one hands focus on, because a closed one never held it. */
export function onPopoverUnmount(open: boolean, sessionId: string, handOff: (sessionId: string) => void): void {
  if (open) handOff(sessionId)
}
