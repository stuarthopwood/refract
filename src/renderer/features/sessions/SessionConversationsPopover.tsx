import { HistoryIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, KeyboardEvent, PointerEvent, RefObject } from 'react'
import { isOpening, notifyPersistentError, useSessionsStore } from '@/state'
import { IconButton } from '@/components/IconButton'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { focusSessionRow } from '@/lib/focus'
import type { SessionSummary } from '../../../shared/ipc'
import { ConversationDeleteDialog } from '../chat/ConversationDeleteDialog'
import { startNewConversation, switchToConversation } from '../chat/conversationActions'
import { useConversationDelete } from '../chat/useConversationDelete'
import { SessionConversationListView, capConversations } from './SessionConversationListView'
import {
  conversationsBlockedReason,
  conversationsLabel,
  deleteStartedUnderOpenPopover,
  focusAfterDelete,
  runSwitch,
  shownConversationCount,
  sortNewestFirst
} from './sessionConversationsModel'
import { useConversationCount } from './useConversationCount'
import { useSessionConversations } from './useSessionConversations'

interface ListState {
  loading: boolean
  error: string | null
  length: number
}

const LOADING: ListState = { loading: true, error: null, length: 0 }

// The panel is portaled, but React still bubbles its events to the Session row, whose context menu and open
// button would otherwise react to clicks, right-clicks and keys that belong to the popover. Only propagation
// stops: the default action must survive so the native and Radix layers still behave.
export const STOP_AT_POPOVER = {
  onContextMenu: (event: Pick<MouseEvent, 'stopPropagation'>) => event.stopPropagation(),
  onClick: (event: Pick<MouseEvent, 'stopPropagation'>) => event.stopPropagation(),
  onPointerDown: (event: Pick<PointerEvent, 'stopPropagation'>) => event.stopPropagation(),
  onKeyDown: (event: Pick<KeyboardEvent, 'stopPropagation'>) => event.stopPropagation()
}

/** Bounded by the room Radix reports, so a long list scrolls inside the panel instead of running off the window. */
export const POPOVER_PANEL_CLASS =
  'max-h-[min(30rem,var(--radix-popover-content-available-height))] w-[min(20rem,var(--radix-popover-content-available-width))] overflow-y-auto p-1'

const conversationSelector = (file: string) => `[data-conversation-file="${CSS.escape(file)}"]`

function ConversationsPanel({
  session,
  onClose,
  onSelect,
  onListState,
  onBusyChange,
  onCount
}: {
  session: SessionSummary
  onClose(): void
  onSelect(): void
  onListState(state: ListState): void
  onBusyChange(busy: boolean): void
  onCount(count: number): void
}) {
  const sessionId = session.id
  const opening = useSessionsStore((state) => isOpening(state, sessionId))
  const { conversations, setConversations, loading, error, reload } = useSessionConversations(sessionId, true)
  const idle = session.status === 'idle' || session.status === 'stopped'
  const [showAll, setShowAll] = useState(false)
  const [switching, setSwitching] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const pendingFocus = useRef<{ file: string | null } | null>(null)
  const lastAsked = useRef<string | null>(null)

  const sorted = useMemo(() => sortNewestFirst(conversations), [conversations])
  const remove = useConversationDelete(sessionId, idle, setConversations, (file) => {
    const row = listRef.current?.querySelector<HTMLElement>(conversationSelector(file))
    const active = document.activeElement
    pendingFocus.current = focusAfterDelete({
      visibleFiles: capConversations(sorted, showAll).visible.map((conversation) => conversation.file),
      deleted: file,
      // The delete runs in the background: only take focus when it was on the deleted row (or lost).
      focusWasOnRowOrLost: Boolean(row) && (row!.contains(active) || active === document.body)
    })
  })

  useEffect(() => {
    const pending = pendingFocus.current
    if (!pending) return
    pendingFocus.current = null
    const row = pending.file === null ? null : listRef.current?.querySelector<HTMLElement>(`${conversationSelector(pending.file)} [data-choice-item]`)
    // The modal popover traps focus, so the History button is reached by closing it: Radix returns focus to its trigger.
    if (row) row.focus()
    else onClose()
  }, [conversations, onClose])

  useEffect(() => {
    if (!loading && !error) onCount(conversations.length)
  }, [loading, error, conversations.length, onCount])

  useEffect(() => onListState({ loading, error, length: conversations.length }), [loading, error, conversations.length, onListState])

  const busy = remove.target !== null || remove.deleting.size > 0
  useEffect(() => {
    onBusyChange(busy)
    return () => onBusyChange(false)
  }, [busy, onBusyChange])

  // The persistent toast outlives the popover, so a failure is never lost when it closes.
  useEffect(() => {
    if (remove.failure) notifyPersistentError(remove.failure)
  }, [remove.failure])

  const blockedReason = conversationsBlockedReason({ idle, opening, switching })
  const run = (action: () => Promise<boolean>) => void runSwitch(action, { setSwitching, close: onClose, onSelect })

  return (
    <div {...STOP_AT_POPOVER}>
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
        onNew={() => run(() => startNewConversation(sessionId))}
        onOpen={(file) => run(() => switchToConversation(sessionId, file))}
        onDelete={(conversation) => {
          lastAsked.current = conversation.file
          remove.ask(conversation)
        }}
      />
      <p role="status" className="sr-only">
        {remove.status}
      </p>
      {(remove.target !== null || remove.deleting.size > 0) && (
        <ConversationDeleteDialog
          remove={remove}
          onCloseAutoFocus={() => {
            const file = lastAsked.current
            // The row the dialog was opened from is still there: let Radix hand focus back to it.
            if (file && listRef.current?.querySelector(conversationSelector(file))) return false
            if (!listRef.current?.contains(document.activeElement)) onClose()
          }}
        />
      )}
    </div>
  )
}

/** The History icon beside a Session row's ellipsis and the popover listing that Session's Conversations. */
export function SessionConversationsPopover({
  session,
  buttonClassName,
  armed = false,
  onSelect
}: {
  session: SessionSummary
  buttonClassName?: string
  /** True once the row was hovered or focused: the count starts reading before the button is touched. */
  armed?: boolean
  onSelect(): void
}) {
  const sessionId = session.id
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<ListState>(LOADING)
  const { count, arm, report } = useConversationCount(sessionId, open)
  const busyRef = useRef(false)
  const openRef = useRef(open)
  openRef.current = open
  const buttonRef: RefObject<HTMLButtonElement | null> = useRef(null)

  useEffect(() => {
    if (armed) arm()
  }, [armed, arm])

  // The row's own rescue only covers focus inside the row; this panel is portaled, so its focus is stranded when the Session goes.
  useEffect(
    () =>
      useSessionsStore.subscribe((state, prev) => {
        if (state.deletingIds === prev.deletingIds) return
        if (!deleteStartedUnderOpenPopover({ deleting: state.deletingIds, prevDeleting: prev.deletingIds, sessionId, open: openRef.current })) return
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) focusSessionRow(sessionId)
        })
      }),
    [sessionId]
  )

  const onBusyChange = useCallback((busy: boolean) => void (busyRef.current = busy), [])
  const onClose = useCallback(() => setOpen(false), [])
  const label = conversationsLabel(shownConversationCount({ open, loading: list.loading, error: list.error, listLength: list.length, count }))

  return (
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        // A delete in flight (or awaiting its confirmation) keeps the list, and its dialog, mounted.
        if (!next && busyRef.current) return
        if (next) {
          setList(LOADING)
          arm()
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <IconButton ref={buttonRef} size="icon-xs" label={label} onPointerEnter={arm} onFocus={arm} className={buttonClassName}>
          <HistoryIcon aria-hidden className="size-4" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className={POPOVER_PANEL_CLASS}
        aria-label={`Conversations of ${session.name}`}
        {...STOP_AT_POPOVER}
      >
        <ConversationsPanel session={session} onClose={onClose} onSelect={onSelect} onListState={setList} onBusyChange={onBusyChange} onCount={report} />
      </PopoverContent>
    </Popover>
  )
}
