import { HistoryIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isOpening, useSessionsStore } from '@/state'
import { IconButton } from '@/components/IconButton'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { SessionSummary } from '../../../shared/ipc'
import type { ConversationInfo } from '../../../shared/model'
import { ConversationDeleteDialog } from '../chat/ConversationDeleteDialog'
import { startNewConversation, switchToConversation } from '../chat/conversationActions'
import { useConversationDelete } from '../chat/useConversationDelete'
import { SessionConversationListView, fileAfterDelete } from './SessionConversationListView'
import { useConversationCount } from './useConversationCount'
import { useSessionConversations } from './useSessionConversations'

const newestFirst = (a: ConversationInfo, b: ConversationInfo) => b.createdAt.localeCompare(a.createdAt)

/** Where focus goes after a delete: the row that took the deleted row's place, or the History button once the list is empty. */
type PendingFocus = { file: string | null }

/** The History icon beside a Session row's ellipsis and the popover listing that Session's Conversations. */
export function SessionConversationsPopover({
  session,
  buttonClassName,
  onSelect
}: {
  session: SessionSummary
  buttonClassName?: string
  onSelect(): void
}) {
  const sessionId = session.id
  const [open, setOpen] = useState(false)
  const opening = useSessionsStore((state) => isOpening(state, sessionId))
  const { count, arm } = useConversationCount(sessionId)
  const { conversations, setConversations, loading, error, reload } = useSessionConversations(sessionId, open)
  const idle = session.status === 'idle' || session.status === 'stopped'
  const [showAll, setShowAll] = useState(false)
  const [switching, setSwitching] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const pendingFocus = useRef<PendingFocus | null>(null)

  const sorted = useMemo(() => [...conversations].sort(newestFirst), [conversations])
  const remove = useConversationDelete(sessionId, idle, setConversations, (file) => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`[data-conversation-file="${CSS.escape(file)}"]`)
    const active = document.activeElement
    // Only take focus when it was on the deleted row (or lost); the delete runs in the background.
    if (!row || !(row.contains(active) || active === document.body)) return
    pendingFocus.current = { file: fileAfterDelete(sorted.map((conversation) => conversation.file), file) }
  })

  useEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    pendingFocus.current = null
    const row = pending.file === null ? null : listRef.current?.querySelector<HTMLElement>(`[data-conversation-file="${CSS.escape(pending.file)}"] [data-choice-item]`)
    ;(row ?? buttonRef.current)?.focus()
  }, [conversations])

  const blockedReason = !idle ? 'The agent is working' : opening ? 'The Session is starting' : switching ? 'Switching conversation…' : null

  const run = useCallback(
    async (action: () => Promise<boolean>) => {
      setSwitching(true)
      try {
        if (await action()) {
          setOpen(false)
          onSelect()
        }
      } finally {
        setSwitching(false)
      }
    },
    [onSelect]
  )
  const handleOpen = useCallback((file: string) => void run(() => switchToConversation(sessionId, file)), [run, sessionId])
  const handleNew = useCallback(() => void run(() => startNewConversation(sessionId)), [run, sessionId])

  // While the list is open its own read is the freshest count.
  const shownCount = open && !loading && !error ? conversations.length : count
  const label = shownCount === null ? 'Conversations' : `Conversations (${shownCount})`

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) arm()
          else setShowAll(false)
        }}
      >
        <PopoverTrigger asChild>
          <IconButton
            ref={buttonRef}
            size="icon-xs"
            label={label}
            aria-haspopup="dialog"
            // The tooltip already carries the name; a second description would repeat it.
            aria-describedby={undefined}
            onPointerEnter={arm}
            onFocus={arm}
            className={buttonClassName}
          >
            <HistoryIcon aria-hidden className="size-4" />
          </IconButton>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-80 max-w-[calc(100vw-1rem)] p-1"
          aria-label={`Conversations of ${session.name}`}
          // The delete confirmation lives outside the popover; interacting with it must not dismiss the list.
          onInteractOutside={(event) => {
            if (remove.target !== null) event.preventDefault()
          }}
        >
          <SessionConversationListView
            sessionName={session.name}
            loading={loading}
            error={error}
            conversations={sorted}
            showAll={showAll}
            blockedReason={blockedReason}
            deleting={remove.deleting}
            listRef={listRef}
            onReload={() => void reload()}
            onShowAll={() => setShowAll(true)}
            onNew={handleNew}
            onOpen={handleOpen}
            onDelete={remove.ask}
          />
          <p role="status" className="sr-only">
            {remove.status}
          </p>
          <p role="alert" className="sr-only">
            {remove.failure}
          </p>
        </PopoverContent>
      </Popover>
      {(remove.target !== null || remove.deleting.size > 0) && <ConversationDeleteDialog remove={remove} />}
    </>
  )
}
