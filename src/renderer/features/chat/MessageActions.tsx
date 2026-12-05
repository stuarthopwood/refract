// Rewind, Fork and Edit and resend on chat log messages. One provider per transcript holds the Conversation
// tree and the shared confirmation, so a row only asks "what can I do for this message?" and mounts no state of its own.
import * as React from 'react'
import { notifyInfo } from '@/state/notify'
import type { ConversationTree, ConversationTreeEntry, TranscriptItem } from '../../../shared/model'
import { turnEntries } from './messageEntry'
import { RewindConfirmDialog } from './RewindConfirmDialog'
import { focusComposer, useConversationActions } from './useConversationActions'

/** What one matched message can do right now. */
export interface MessageActionState {
  /** Why Rewind, Fork and Edit and resend are off (the agent is working), or null. */
  reason: string | null
  /** An action is already running. */
  busy: boolean
  /** The message of the last refused or failed action on this message, shown next to it. */
  error: string | null
  /** `opener` is what gets focus back if the confirmation is cancelled; omitted, the focused element is used. */
  rewindToHere: (opener?: HTMLElement | null) => void
  editAndResend: (opener?: HTMLElement | null) => void
  fork: () => void
}

interface MessageActionsValue {
  entries: ReadonlyMap<string, ConversationTreeEntry>
  reason: string | null
  busy: boolean
  actionError: { entryId: string; message: string } | null
  arm: () => void
  rewindToHere: (entry: ConversationTreeEntry, opener?: HTMLElement | null) => void
  editAndResend: (entry: ConversationTreeEntry, opener?: HTMLElement | null) => void
  fork: (entry: ConversationTreeEntry) => void
}

const MessageActionsContext = React.createContext<MessageActionsValue | null>(null)

const NO_ACTIONS = { actions: null, arm: () => undefined }

/**
 * The actions for the transcript row `id`, or null when it is not a message the Conversation tree can vouch for (the
 * tree has not loaded, or the row cannot be matched without guessing). `arm` loads the tree on first pointer or focus.
 */
export function useMessageActions(id: string): { actions: MessageActionState | null; arm: () => void } {
  const ctx = React.useContext(MessageActionsContext)
  return React.useMemo(() => {
    const entry = ctx?.entries.get(id)
    if (!ctx || !entry) return ctx ? { actions: null, arm: ctx.arm } : NO_ACTIONS
    return {
      arm: ctx.arm,
      actions: {
        reason: ctx.reason,
        busy: ctx.busy,
        error: ctx.actionError?.entryId === entry.id ? ctx.actionError.message : null,
        rewindToHere: (opener) => ctx.rewindToHere(entry, opener),
        editAndResend: (opener) => ctx.editAndResend(entry, opener),
        fork: () => ctx.fork(entry)
      }
    }
  }, [ctx, id])
}

interface MessageActionsProviderProps {
  sessionId: string
  items: readonly TranscriptItem[]
  children: React.ReactNode
}

export function MessageActionsProvider({ sessionId, items, children }: MessageActionsProviderProps) {
  // A Fork replaces the transcript, so the composer takes focus; a Rewind's confirmation does it as it closes.
  const onDone = React.useCallback((kind: 'fork' | 'rewind') => {
    if (kind === 'fork') focusComposer(sessionId)
  }, [sessionId])
  const conversation = useConversationActions(sessionId, onDone)
  const { reason, busy, actionError, notice, setNotice, fork, rewindToHere: requestRewindToHere, editAndResend: requestEditAndResend, focusComposerIfPending } = conversation
  const idle = reason === null

  // Focus returns here when a Rewind confirmation is cancelled, since the menu that opened it is already gone.
  const openerRef = React.useRef<HTMLElement | null>(null)
  const rememberOpener = React.useCallback((opener?: HTMLElement | null) => {
    const active = document.activeElement
    openerRef.current = opener ?? (active instanceof HTMLElement && !active.closest('[role="menu"]') ? active : null)
  }, [])
  const rewindToHere = React.useCallback(
    (entry: ConversationTreeEntry, opener?: HTMLElement | null) => {
      rememberOpener(opener)
      requestRewindToHere(entry)
    },
    [rememberOpener, requestRewindToHere]
  )
  const editAndResend = React.useCallback(
    (entry: ConversationTreeEntry, opener?: HTMLElement | null) => {
      rememberOpener(opener)
      requestEditAndResend(entry)
    },
    [rememberOpener, requestEditAndResend]
  )

  // While the agent works the transcript changes on every token; the match keeps the last settled one so it is not
  // recomputed per token and the actions stay put.
  const [settled, setSettled] = React.useState(items)
  if (idle && settled !== items) setSettled(items)

  const [armed, setArmed] = React.useState(false)
  const [tree, setTree] = React.useState<ConversationTree | null>(null)
  const arm = React.useCallback(() => setArmed(true), [])
  React.useEffect(() => {
    if (!armed || !idle) return
    let stale = false
    void window.refract.conversations.tree(sessionId).then((result) => {
      if (!stale) setTree(result.ok ? result.value : null)
    })
    return () => {
      stale = true
    }
  }, [armed, idle, sessionId, settled])

  // The entries hold message text; nothing is read until a row is touched.
  const entries = React.useMemo(() => turnEntries(tree, settled), [tree, settled])

  React.useEffect(() => {
    if (!notice) return
    notifyInfo(notice)
    setNotice(null)
  }, [notice, setNotice])

  const value = React.useMemo<MessageActionsValue>(
    () => ({ entries, reason, busy, actionError, arm, rewindToHere, editAndResend, fork }),
    [entries, reason, busy, actionError, arm, rewindToHere, editAndResend, fork]
  )

  return (
    <MessageActionsContext.Provider value={value}>
      {children}
      <RewindConfirmDialog
        sessionId={sessionId}
        actions={conversation}
        onCloseAutoFocus={() => {
          if (focusComposerIfPending()) return undefined
          const opener = openerRef.current
          openerRef.current = null
          if (!opener?.isConnected) return false
          opener.focus()
          return undefined
        }}
      />
    </MessageActionsContext.Provider>
  )
}
