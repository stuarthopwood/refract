import { useCallback, useId, useMemo, type MutableRefObject } from 'react'
import { DialogError } from '@/components/DialogError'
import { InlineStatus } from '@/components/InlineStatus'
import { SectionHeading } from '@/components/SectionHeading'
import type { ConversationTreeEntry } from '../../../shared/model'
import { ConversationTreeRow } from './ConversationTreeRow'
import { NOT_CURRENT_TREE_REASON, labelToSave, saveEntryLabel, treeDepths } from './conversationTree'
import type { ConversationActions } from './useConversationActions'
import type { SelectedConversationTree } from './useSelectedConversationTree'

export interface ConversationTreePaneProps {
  sessionId: string
  /** The selected Conversation's tree and its loading state. */
  selected: SelectedConversationTree
  /** The selected Conversation's title; null while none is selected. */
  title: string | null
  /** Only the current Conversation can be labelled, rewound or forked: OMP's commands have no Conversation argument. */
  isCurrent: boolean
  /** Owned by the dialog, which also hosts the Rewind confirmation and the focus return after it. */
  conversation: ConversationActions
  /** The entry whose Rewind button opened the confirmation; the dialog returns focus to it. */
  rewindInvokerId: MutableRefObject<string | null>
}

/** Moves focus back to the Rewind button of the entry a Rewind was requested from; false when that row is gone. */
export function focusRewindInvoker(invokerId: string | null): boolean {
  const button = invokerId ? document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(invokerId)}"] [data-action="rewind"]`) : null
  if (!button) return false
  button.focus()
  return true
}

/** The tree of the selected Conversation: its messages with Label, Rewind and Fork, and why they are unavailable. */
export function ConversationTreePane({ sessionId, selected, title, isCurrent, conversation, rewindInvokerId }: ConversationTreePaneProps) {
  const { tree, loading, error, setTree } = selected
  const { reason: idleReason, busy, actionError, setNotice, notice, fork, requestRewind } = conversation
  const reasonId = useId()
  const reason = title === null ? null : isCurrent ? idleReason : NOT_CURRENT_TREE_REASON
  const depths = useMemo(() => (tree ? treeDepths(tree.entries) : null), [tree])

  const handleLabel = useCallback(
    async (entry: ConversationTreeEntry, draft: string): Promise<string | null> => {
      setNotice(null)
      const failure = await saveEntryLabel(window.refract.conversations.label, sessionId, entry, draft)
      if (failure) return failure
      const label = draft.trim() === '' ? null : draft.trim()
      setTree((current) => (current ? { ...current, entries: current.entries.map((e) => (e.id === entry.id ? { ...e, label } : e)) } : current))
      if (labelToSave(entry.label, draft) !== null) setNotice(label === null ? 'Label removed' : 'Label saved')
      return null
    },
    [sessionId, setNotice, setTree]
  )

  const handleRewindRequest = useCallback(
    (target: ConversationTreeEntry) => {
      rewindInvokerId.current = target.id
      requestRewind(target, 'recover')
    },
    [requestRewind, rewindInvokerId]
  )

  return (
    <section aria-label="Conversation tree for the selected Conversation" data-slot="conversation-tree-pane" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {title !== null && <SectionHeading className="truncate px-0">{title}</SectionHeading>}
      {reason && (
        <InlineStatus tone="notice" density="compact" id={reasonId} className="p-0">
          {reason}
        </InlineStatus>
      )}
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {loading ? (
          <InlineStatus tone="loading" density="compact">Loading…</InlineStatus>
        ) : error ? (
          <DialogError message={error} />
        ) : tree && tree.entries.length === 0 ? (
          <InlineStatus density="compact">No messages in this Conversation yet.</InlineStatus>
        ) : tree && depths ? (
          <ul aria-label="Messages" className="flex min-w-0 flex-col">
            {tree.entries.map((entry) => (
              <ConversationTreeRow
                key={entry.id}
                entry={entry}
                depth={depths.get(entry.id) ?? 0}
                isLeaf={entry.id === tree.leafId}
                actionsDisabled={reason !== null || busy}
                labelDisabled={!isCurrent}
                reasonId={reason ? reasonId : undefined}
                actionError={actionError?.entryId === entry.id ? actionError.message : null}
                onRewind={handleRewindRequest}
                onFork={fork}
                onLabel={handleLabel}
              />
            ))}
          </ul>
        ) : null}
      </div>
      <InlineStatus tone="notice" density="compact" className={notice ? 'p-0' : 'sr-only'}>
        {notice ?? ''}
      </InlineStatus>
    </section>
  )
}
