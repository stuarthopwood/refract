import { useCallback, useEffect, useRef, useState } from 'react'
import { HistoryIcon } from 'lucide-react'
import { DialogError } from '@/components/DialogError'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import type { ConversationInfo } from '../../../shared/model'
import { switchToConversation } from './conversationActions'
import { stepRowIndex } from '../chat-nav/outlineModel'
import { ConversationRow, type RowStepKey } from './ConversationRow'
import { conversationTitle, historySummary } from './conversationDelete'
import { ConversationDeleteDialog } from './ConversationDeleteDialog'
import { FILES_NOT_CHANGED } from './conversationTree'
import { ConversationTreePane, focusRewindInvoker } from './ConversationTreePane'
import { RewindConfirmDialog } from './RewindConfirmDialog'
import { useConversationActions } from './useConversationActions'
import { useConversationDelete } from './useConversationDelete'
import { useSelectedConversationTree } from './useSelectedConversationTree'

interface ConversationsDialogProps {
  sessionId: string
  /** The agent is idle or stopped: deleting is allowed. */
  idle: boolean
  /** Switching is allowed: idle and not reattaching. */
  canSwitch: boolean
  /** A switch or a new Conversation is running. */
  switching: boolean
  onSwitchingChange(switching: boolean): void
}

/** The Conversations dialog behind the header's history button: the list on one side, the selected Conversation's tree on the other. */
export function ConversationsDialog({ sessionId, idle, canSwitch, switching, onSwitchingChange }: ConversationsDialogProps) {
  const [open, setOpen] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [conversations, setConversations] = useState<ConversationInfo[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const rewindInvokerId = useRef<string | null>(null)
  // Where focus goes once a deleted row has left the list: a neighbouring row's file, or null for the heading.
  const pendingFocus = useRef<{ file: string | null } | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const findRow = (file: string) => Array.from(listRef.current?.children ?? []).find((row) => (row as HTMLElement).dataset.conversationFile === file) as HTMLElement | undefined
  const remove = useConversationDelete(sessionId, idle, setConversations, (file) => {
    const row = findRow(file)
    const active = document.activeElement
    // Only take focus when it was on the deleted row (or lost); the delete runs in the background.
    if (!row || !(row.contains(active) || active === document.body)) return
    const neighbour = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null
    pendingFocus.current = { file: neighbour?.dataset.conversationFile ?? null }
  })

  const close = useCallback(() => setOpen(false), [])
  const conversation = useConversationActions(sessionId, close)
  const { busy, setActionError, setNotice, focusComposerAfterClose } = conversation

  // The current Conversation is shown until another is chosen, and again once the chosen one has been deleted.
  const selected = open && !loadingHistory ? (conversations.find((c) => c.file === selectedFile) ?? conversations.find((c) => c.isCurrent) ?? null) : null
  // A closed dialog reads nothing, so its tree entries are dropped with it.
  const selectedTree = useSelectedConversationTree(sessionId, selected)

  useEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    pendingFocus.current = null
    const openButton = pending.file === null ? null : findRow(pending.file)?.querySelector<HTMLElement>('[data-choice-item]')
    ;(openButton ?? headingRef.current)?.focus()
  }, [conversations])

  async function handleOpenChange(next: boolean) {
    if (!next && busy) return
    setOpen(next)
    if (!next) return
    conversation.clearComposerFocus()
    remove.clearNotice()
    setActionError(null)
    setNotice(null)
    setSelectedFile(null)
    setLoadError(null)
    setLoadingHistory(true)
    const result = await window.refract.conversations.list(sessionId)
    setLoadingHistory(false)
    if (!result.ok) {
      setConversations([])
      setLoadError(result.error.message)
      return
    }
    setConversations(result.value)
  }

  const handleOpenConversation = useCallback(
    async (file: string) => {
      onSwitchingChange(true)
      try {
        if (await switchToConversation(sessionId, file)) setOpen(false)
      } finally {
        onSwitchingChange(false)
      }
    },
    [sessionId, onSwitchingChange]
  )

  // Arrow keys move the selection like a click would, never switch; focus follows so the next key acts from the new row.
  const handleStep = useCallback(
    (file: string, key: RowStepKey) => {
      const target = conversations[stepRowIndex(conversations.findIndex((c) => c.file === file), key, conversations.length)]
      if (!target) return
      setSelectedFile(target.file)
      findRow(target.file)?.querySelector<HTMLElement>('[data-choice-item]')?.focus()
    },
    [conversations]
  )

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => void handleOpenChange(next)}>
        <DialogTrigger asChild>
          <IconButton label="Conversation history">
            <HistoryIcon />
          </IconButton>
        </DialogTrigger>
        <DialogContent
          className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-3xl"
          onEscapeKeyDown={(event) => {
            // Escape in a label field only cancels that edit; Radix listens on the document, so the row's own handler cannot stop it.
            if (event.target instanceof Element && event.target.closest('[data-slot="conversation-tree-label-form"]')) event.preventDefault()
          }}
          onCloseAutoFocus={(event) => void focusComposerAfterClose(event)}
        >
          <DialogHeader>
            <DialogTitle ref={headingRef} tabIndex={-1} className="outline-none">
              Conversations
            </DialogTitle>
            <DialogDescription>
              Select a Conversation to see its messages. Press Enter or choose Open to switch. Rewind continues the current Conversation from a message. Fork copies it up to a message into a new one. {FILES_NOT_CHANGED}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 sm:flex-row sm:gap-4">
            <div className="flex max-h-[40vh] min-h-0 min-w-0 shrink-0 flex-col gap-2 overflow-x-hidden overflow-y-auto border-b border-divider pb-3 sm:max-h-none sm:w-2/5 sm:border-b-0 sm:pb-0">
              {loadingHistory ? (
                <InlineStatus tone="loading" density="compact">Loading…</InlineStatus>
              ) : loadError ? null : conversations.length === 0 ? (
                <InlineStatus density="compact">No earlier Conversations.</InlineStatus>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{historySummary(conversations)}</p>
                  <ul ref={listRef} className="flex min-w-0 flex-col">
                    {conversations.map((info) => (
                      <ConversationRow
                        key={info.file}
                        conversation={info}
                        openDisabled={!canSwitch || switching}
                        deleting={remove.deleting.has(info.file)}
                        selected={info.file === selected?.file}
                        onOpen={handleOpenConversation}
                        onSelect={setSelectedFile}
                        onStep={handleStep}
                        onDelete={remove.ask}
                      />
                    ))}
                  </ul>
                </>
              )}
              <InlineStatus tone="notice" density="compact" className={cn('p-0', !remove.status && 'sr-only')}>
                {remove.status}
              </InlineStatus>
              <DialogError message={loadError} />
              <DialogError message={remove.failure} />
            </div>
            <ConversationTreePane
              sessionId={sessionId}
              selected={selectedTree}
              title={selected ? conversationTitle(selected) : null}
              isCurrent={selected?.isCurrent ?? false}
              conversation={conversation}
              rewindInvokerId={rewindInvokerId}
            />
          </div>
        </DialogContent>
      </Dialog>
      <RewindConfirmDialog
        sessionId={sessionId}
        actions={conversation}
        // The Rewind button that opened the confirmation is the one place focus can return to; when the dialog has already closed it is gone.
        onCloseAutoFocus={(event) => {
          if (focusComposerAfterClose(event)) return true
          return focusRewindInvoker(rewindInvokerId.current)
        }}
      />
      <ConversationDeleteDialog remove={remove} />
    </>
  )
}
