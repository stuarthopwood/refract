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
 * Focus counts as "on the deleted row" when it is on the row, lost to the body, or still inside the delete dialog: a
 * delete that lands while the dialog's exit animation runs must still move focus on instead of closing the popover.
 */
export function focusIsOnRowOrLost(input: {
  rowPresent: boolean
  activeInRow: boolean
  activeIsBody: boolean
  activeInDeleteDialog: boolean
}): boolean {
  return input.rowPresent && (input.activeInRow || input.activeIsBody || input.activeInDeleteDialog)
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

export type DialogCloseFocus = 'asked-delete-button' | 'keep' | 'rescue'

/**
 * Where focus goes when the delete dialog closes. Cancel and a refusal return to the asked row's delete button (the
 * dialog opens from a state flag, so Radix has no trigger to give it back to); a confirm leaves it for the removal or
 * the failure to place; otherwise a panel that lost focus is rescued.
 */
export function dialogCloseFocus(input: { askedButtonUsable: boolean; deleteInFlight: boolean; focusInPanel: boolean }): DialogCloseFocus {
  if (input.askedButtonUsable) return 'asked-delete-button'
  return input.deleteInFlight || input.focusInPanel ? 'keep' : 'rescue'
}

/** True only on the store update that takes the History button away (Session deleting or archived) while its popover is open. */
export function buttonGoneUnderOpenPopover(input: { open: boolean; shownBefore: boolean; shownNow: boolean }): boolean {
  return input.open && input.shownBefore && !input.shownNow
}

export type RescueStep = 'wait' | 'rescue' | 'stop'

/**
 * The panel is portaled and modal, so focus can only be moved once it has unmounted (Radix would pull it back before):
 * wait for that, then rescue only focus that is truly lost, and give up after a bounded number of frames.
 */
export function rescueStep(input: { panelConnected: boolean; focusLost: boolean; framesLeft: number }): RescueStep {
  if (input.panelConnected) return input.framesLeft > 0 ? 'wait' : 'stop'
  return input.focusLost ? 'rescue' : 'stop'
}

/** After a successful switch focus follows the user into the chat when its pane is there; otherwise Radix returns it to the History button. */
export function focusAfterSwitch(input: { switched: boolean; chatFocusable: boolean }): 'chat' | 'history-button' {
  return input.switched && input.chatFocusable ? 'chat' : 'history-button'
}

/** The delete's own reports: they fire from its success and failure branches, so they survive the popover closing mid-delete. */
export function conversationDeleteReports(hooks: {
  notifyError(message: string): void
  notifyFreed(message: string): void
  restoreFocus(): void
}): { onFailure(message: string): void; onFreed(message: string): void } {
  return {
    onFailure: (message) => {
      hooks.notifyError(message)
      hooks.restoreFocus()
    },
    onFreed: hooks.notifyFreed
  }
}
