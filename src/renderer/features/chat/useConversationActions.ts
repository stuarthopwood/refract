// Rewind and Fork on one Conversation entry, shared by the Conversations dialog and the chat log's message actions.
// The IPC round trips live in plain async functions so they test without a DOM; the hook adds the state around them.
import { useCallback, useState } from 'react'
import { isOpening, useSessionsStore } from '@/state/sessions-store'
import { useChatScrollStore } from '@/state/scroll-store'
import { useDraftStore } from '@/state/draft-store'
import { notifyInfo } from '@/state/notify'
import type { ConversationTreeEntry } from '../../../shared/model'
import { applySnapshot } from './applySnapshot'
import { emitConversationsChanged } from './conversationChanges'
import { NOT_IDLE_TREE_REASON, composerTextAfterRewind, treeActionMessage } from './conversationTree'

export const SUMMARY_CANCELLED_NOTICE = 'The summary was cancelled. The Conversation was not changed.'
export const FORKED_NOTICE = 'Forked into a new Conversation. The original stays in the history.'

/** What a Rewind does with the composer: `recover` puts the message back (kept above any typed draft), `keep` leaves the draft alone. */
export type RewindDraft = 'recover' | 'keep'

export type ActionOutcome = { kind: 'done' } | { kind: 'cancelled' } | { kind: 'failed'; message: string }

/** Why Rewind and Fork are unavailable, or null. They race a running turn and a reattach still in flight, so both must be over. */
export function refusalReason(status: string | undefined, opening: boolean): string | null {
  return status === 'idle' && !opening ? null : NOT_IDLE_TREE_REASON
}

/** Forks the Conversation at `entryId` into a new current one and applies its transcript. */
export async function runFork(sessionId: string, entryId: string): Promise<ActionOutcome> {
  // Cleared before awaiting, like opening a Conversation: the new transcript must not land on the old scroll position.
  const previousScroll = useChatScrollStore.getState().bySession[sessionId]
  useChatScrollStore.getState().clear(sessionId)
  useChatScrollStore.getState().setInFlight(sessionId, true)
  try {
    const result = await window.refract.conversations.fork(sessionId, entryId)
    if (!result.ok) {
      useChatScrollStore.getState().restoreIfAbsent(sessionId, previousScroll)
      return { kind: 'failed', message: treeActionMessage(result.error) }
    }
    useChatScrollStore.getState().clear(sessionId)
    applySnapshot(sessionId, result.value.snapshot)
    emitConversationsChanged(sessionId)
    notifyInfo(FORKED_NOTICE)
    return { kind: 'done' }
  } finally {
    useChatScrollStore.getState().setInFlight(sessionId, false)
  }
}

/** Rewinds the Conversation to `entryId` and applies its transcript; `draft` says whether the message comes back into the composer. */
export async function runRewind(sessionId: string, entryId: string, summarize: boolean, draft: RewindDraft): Promise<ActionOutcome> {
  useChatScrollStore.getState().setInFlight(sessionId, true)
  try {
    const result = await window.refract.conversations.rewind(sessionId, entryId, summarize)
    if (!result.ok) return { kind: 'failed', message: treeActionMessage(result.error) }
    if (result.value.cancelled) return { kind: 'cancelled' }
    useChatScrollStore.getState().clear(sessionId)
    applySnapshot(sessionId, result.value.snapshot)
    if (draft === 'recover') {
      const drafts = useDraftStore.getState()
      drafts.setText(sessionId, composerTextAfterRewind(drafts.bySession[sessionId]?.text ?? '', result.value.editorText))
    }
    return { kind: 'done' }
  } finally {
    useChatScrollStore.getState().setInFlight(sessionId, false)
  }
}

export function focusComposer(sessionId: string): void {
  document.querySelector<HTMLElement>(`[data-session-pane="${CSS.escape(sessionId)}"] [aria-label="Message"]`)?.focus()
}

/**
 * Composer focus owed after a Rewind. Claiming does not clear it: the Conversations dialog and its Rewind confirmation can
 * both close in the same commit, Radix fires their close handlers in either order, and each must keep the composer
 * focused rather than let the other's Radix restore take it back to a trigger.
 */
export function composerFocusHandoff() {
  let pending = false
  return {
    arm: () => {
      pending = true
    },
    reset: () => {
      pending = false
    },
    claim(focus: () => void): boolean {
      if (pending) focus()
      return pending
    }
  }
}

interface RewindRequest {
  entry: ConversationTreeEntry
  draft: RewindDraft
}

/** What `useConversationActions` hands its consumers. */
export interface ConversationActions {
  /** Null when Rewind and Fork can run; otherwise the text to show as the disabled reason. */
  reason: string | null
  canAct: boolean
  busy: boolean
  working: 'rewind' | 'fork' | null
  actionError: { entryId: string; message: string } | null
  setActionError: (error: { entryId: string; message: string } | null) => void
  notice: string | null
  setNotice: (notice: string | null) => void
  summarize: boolean
  setSummarize: (summarize: boolean) => void
  rewindEntry: ConversationTreeEntry | null
  fork: (entry: ConversationTreeEntry) => Promise<void>
  requestRewind: (entry: ConversationTreeEntry, draft: RewindDraft) => void
  rewindToHere: (entry: ConversationTreeEntry) => void
  editAndResend: (entry: ConversationTreeEntry) => void
  cancelRewind: () => void
  confirmRewind: () => Promise<void>
  focusComposerIfPending: () => boolean
  focusComposerAfterClose: (event: Event) => boolean
  /** Forget a Rewind's owed composer focus; the Conversations dialog calls it on opening so a stale one never steals its close. */
  clearComposerFocus: () => void
}

/**
 * Rewind, Fork, Edit and resend for one Session. `onDone` runs after a Fork or a Rewind took effect, told which (the
 * Conversations dialog closes itself there). A Rewind is two steps: a request opens the confirmation, `confirmRewind` runs it.
 */
export function useConversationActions(sessionId: string, onDone?: (kind: 'fork' | 'rewind') => void): ConversationActions {
  const reason = useSessionsStore((s) => refusalReason(s.sessions.find((x) => x.id === sessionId)?.status, isOpening(s, sessionId)))
  const [rewindRequest, setRewindRequest] = useState<RewindRequest | null>(null)
  const [summarize, setSummarize] = useState(false)
  const [working, setWorking] = useState<'rewind' | 'fork' | null>(null)
  const [actionError, setActionError] = useState<{ entryId: string; message: string } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [handoff] = useState(composerFocusHandoff)
  const busy = working !== null

  const fork = useCallback(
    async (entry: ConversationTreeEntry) => {
      if (busy || reason) return
      setWorking('fork')
      setActionError(null)
      setNotice(null)
      try {
        const outcome = await runFork(sessionId, entry.id)
        if (outcome.kind === 'failed') setActionError({ entryId: entry.id, message: outcome.message })
        else onDone?.('fork')
      } finally {
        setWorking(null)
      }
    },
    [busy, reason, sessionId, onDone]
  )

  const requestRewind = useCallback(
    (entry: ConversationTreeEntry, draft: RewindDraft) => {
      if (busy || reason) return
      handoff.reset()
      setSummarize(false)
      setActionError(null)
      setRewindRequest({ entry, draft })
    },
    [busy, reason, handoff]
  )

  /** Rewind to a message and leave the composer draft alone. */
  const rewindToHere = useCallback((entry: ConversationTreeEntry) => requestRewind(entry, 'keep'), [requestRewind])
  /** Rewind to a user message and put its text in the composer, unsent. */
  const editAndResend = useCallback((entry: ConversationTreeEntry) => requestRewind(entry, 'recover'), [requestRewind])
  const cancelRewind = useCallback(() => setRewindRequest(null), [])

  const confirmRewind = useCallback(async () => {
    if (busy || !rewindRequest) return
    const { entry, draft } = rewindRequest
    setWorking('rewind')
    setActionError(null)
    try {
      const outcome = await runRewind(sessionId, entry.id, summarize, draft)
      if (outcome.kind === 'failed') {
        setActionError({ entryId: entry.id, message: outcome.message })
        return
      }
      setRewindRequest(null)
      if (outcome.kind === 'cancelled') {
        setNotice(SUMMARY_CANCELLED_NOTICE)
        return
      }
      handoff.arm()
      onDone?.('rewind')
    } finally {
      setWorking(null)
    }
  }, [busy, rewindRequest, sessionId, summarize, onDone, handoff])

  /**
   * For the `onCloseAutoFocus` of whichever dialog closes after a Rewind took effect: Radix would otherwise restore
   * focus to the control that opened it, which the new transcript has usually removed. Returns true when it moved
   * focus to the composer instead.
   */
  const focusComposerIfPending = useCallback((): boolean => handoff.claim(() => focusComposer(sessionId)), [handoff, sessionId])

  const focusComposerAfterClose = useCallback(
    (event: Event): boolean => {
      if (!focusComposerIfPending()) return false
      event.preventDefault()
      return true
    },
    [focusComposerIfPending]
  )

  return {
    /** Null when Rewind and Fork can run; otherwise the text to show as the disabled reason. */
    reason,
    canAct: reason === null,
    busy,
    working,
    actionError,
    setActionError,
    notice,
    setNotice,
    summarize,
    setSummarize,
    rewindEntry: rewindRequest?.entry ?? null,
    fork,
    requestRewind,
    rewindToHere,
    editAndResend,
    cancelRewind,
    confirmRewind,
    focusComposerIfPending,
    focusComposerAfterClose,
    clearComposerFocus: handoff.reset
  }
}
