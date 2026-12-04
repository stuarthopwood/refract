import { useCallback, useMemo, useRef, useState } from 'react'
import { GitBranchIcon } from 'lucide-react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { DialogError } from '@/components/DialogError'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { CHECKBOX_BOX_ONLY_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { ConversationTree, ConversationTreeEntry } from '../../../shared/model'
import { ConversationTreeRow } from './ConversationTreeRow'
import { FILES_NOT_CHANGED, labelToSave, saveEntryLabel, treeActionMessage, treeDepths } from './conversationTree'
import { useConversationActions } from './useConversationActions'

const REASON_ID = 'conversation-tree-reason'

/** Opens the current Conversation's tree: label an entry, Rewind to it, or Fork a new Conversation from it (#696). */
export function ConversationTreeDialog({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [tree, setTree] = useState<ConversationTree | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const rewindInvokerId = useRef<string | null>(null)

  const close = useCallback(() => {
    setOpen(false)
    // The entries are dropped with the dialog so a closed one holds no transcript text.
    setTree(null)
  }, [])

  const { reason, canAct, busy, working, actionError, setActionError, notice, setNotice, summarize, setSummarize, rewindEntry, fork, requestRewind, cancelRewind, confirmRewind, focusComposerAfterClose } = useConversationActions(sessionId, close)

  async function loadTree() {
    setLoading(true)
    setLoadError(null)
    const result = await window.refract.conversations.tree(sessionId)
    setLoading(false)
    if (result.ok) setTree(result.value)
    else setLoadError(treeActionMessage(result.error))
  }

  function handleOpenChange(next: boolean) {
    if (!next && busy) return
    if (!next) {
      close()
      return
    }
    setOpen(true)
    setActionError(null)
    setNotice(null)
    void loadTree()
  }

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
    [sessionId, setNotice]
  )

  const handleRewindRequest = useCallback(
    (target: ConversationTreeEntry) => {
      rewindInvokerId.current = target.id
      requestRewind(target, 'recover')
    },
    [requestRewind]
  )

  const depths = useMemo(() => (tree ? treeDepths(tree.entries) : null), [tree])

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>
          <IconButton label="Conversation tree">
            <GitBranchIcon />
          </IconButton>
        </DialogTrigger>
        <DialogContent
          className="max-h-[70vh] overflow-x-hidden overflow-y-auto sm:max-w-lg"
          onEscapeKeyDown={(event) => {
            // Escape in a label field only cancels that edit; Radix listens on the document, so the row's own handler cannot stop it.
            if (event.target instanceof Element && event.target.closest('[data-slot="conversation-tree-label-form"]')) event.preventDefault()
          }}
          onCloseAutoFocus={(event) => void focusComposerAfterClose(event)}
        >
          <DialogHeader>
            <DialogTitle>Conversation tree</DialogTitle>
            <DialogDescription>Rewind continues this Conversation from a message. Fork copies the Conversation up to a message into a new one. {FILES_NOT_CHANGED}</DialogDescription>
          </DialogHeader>
          {!canAct && (
            <InlineStatus tone="notice" density="compact" id={REASON_ID} className="p-0">
              {reason}
            </InlineStatus>
          )}
          {loading ? (
            <InlineStatus tone="loading" density="compact">Loading…</InlineStatus>
          ) : loadError ? (
            <DialogError message={loadError} />
          ) : tree && tree.entries.length === 0 ? (
            <InlineStatus density="compact">No messages in this Conversation yet.</InlineStatus>
          ) : tree && depths ? (
            <ul aria-label="Messages" className="flex min-w-0 flex-col gap-1">
              {tree.entries.map((entry) => (
                <ConversationTreeRow
                  key={entry.id}
                  entry={entry}
                  depth={depths.get(entry.id) ?? 0}
                  isLeaf={entry.id === tree.leafId}
                  actionsDisabled={!canAct || busy}
                  reasonId={canAct ? undefined : REASON_ID}
                  actionError={actionError?.entryId === entry.id ? actionError.message : null}
                  onRewind={handleRewindRequest}
                  onFork={fork}
                  onLabel={handleLabel}
                />
              ))}
            </ul>
          ) : null}
          <InlineStatus tone="notice" density="compact" className={notice ? 'p-0' : 'sr-only'}>
            {notice ?? ''}
          </InlineStatus>
        </DialogContent>
      </Dialog>
      <ConfirmAlertDialog
        open={rewindEntry !== null}
        busy={working === 'rewind'}
        title="Rewind to here?"
        description={`The Conversation continues from this message and the messages after it leave the transcript. ${FILES_NOT_CHANGED}`}
        confirmLabel="Rewind"
        busyLabel={summarize ? 'Rewinding and summarising…' : 'Rewinding…'}
        error={actionError && actionError.entryId === rewindEntry?.id ? actionError.message : null}
        bodyLabel="Rewind options"
        onCancel={cancelRewind}
        onConfirm={() => void confirmRewind()}
        onCloseAutoFocus={() => {
          // The Rewind button that opened this dialog is the one place focus can return to; when the tree has already closed it is gone.
          const id = rewindInvokerId.current
          const button = id ? document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(id)}"] [data-action="rewind"]`) : null
          if (!button) return false
          button.focus()
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <CheckboxItem checked={summarize} aria-disabled={working === 'rewind'} className={CHECKBOX_BOX_ONLY_CLASS} onCheckedChange={(next) => !busy && setSummarize(next === true)}>
            <CheckboxIndicator />
          </CheckboxItem>
          Summarise the abandoned branch
        </label>
        {working === 'rewind' && summarize && (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => void window.refract.conversations.abortSummary(sessionId)}>
            Cancel summary
          </Button>
        )}
      </ConfirmAlertDialog>
    </>
  )
}
