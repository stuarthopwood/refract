import { HistoryIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, KeyboardEvent, PointerEvent, RefObject } from 'react'
import { isOpening, notifyInfo, notifyPersistentError, useSessionsStore } from '@/state'
import { IconButton } from '@/components/IconButton'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { focusNeighbourSessionRow, focusSessionPane, focusSessionRow } from '@/lib/focus'
import type { SessionSummary } from '../../../shared/ipc'
import { ConversationDeleteDialog } from '../chat/ConversationDeleteDialog'
import { startNewConversation, switchToConversation } from '../chat/conversationActions'
import { useConversationDelete } from '../chat/useConversationDelete'
import { SessionConversationListView } from './SessionConversationListView'
import {
  buttonGoneUnderOpenPopover,
  conversationDeleteReports,
  conversationsBlockedReason,
  conversationsLabel,
  dialogCloseFocus,
  focusAfterSwitch,
  focusIsOnRowOrLost,
  planFocusAtRemoval,
  rescueStep,
  runSwitch,
  shownConversationCount,
  showsConversationsButton,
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
// stops: the default action must survive so the native and Radix layers still behave. Keydown stops too because
// the row handles keys itself (its roving arrows, Enter and Delete).
export const STOP_AT_POPOVER = {
  onContextMenu: (event: Pick<MouseEvent, 'stopPropagation'>) => event.stopPropagation(),
  onClick: (event: Pick<MouseEvent, 'stopPropagation'>) => event.stopPropagation(),
  onPointerDown: (event: Pick<PointerEvent, 'stopPropagation'>) => event.stopPropagation(),
  onKeyDown: (event: Pick<KeyboardEvent, 'stopPropagation'>) => event.stopPropagation()
}

/** Bounded by the room Radix reports, so a long list scrolls inside the panel instead of running off the window. */
export const POPOVER_PANEL_CLASS =
  'max-h-[min(30rem,var(--radix-popover-content-available-height))] w-[min(20rem,var(--radix-popover-content-available-width))] overflow-y-auto p-0'

/** The panel's own props; propagation also stops here because the scroll gutter and the panel edge sit outside the inner wrapper. */
export const POPOVER_PANEL_PROPS = { align: 'end', collisionPadding: 8, className: POPOVER_PANEL_CLASS, ...STOP_AT_POPOVER } as const

/** Frames the rescue waits for the portaled panel to unmount before it gives up. */
const RESCUE_FRAMES = 30

const conversationSelector = (file: string) => `[data-conversation-file="${CSS.escape(file)}"]`
const DELETE_BUTTON = 'button[aria-label^="Delete "]'

/** Radix pulls focus back into a modal panel while it is mounted, so the Session row only gets it once the panel is gone. */
function rescueFocusOnceUnmounted(sessionId: string, panel: Element | null): void {
  let framesLeft = RESCUE_FRAMES
  const tick = () => {
    const active = document.activeElement
    const step = rescueStep({ panelConnected: Boolean(panel?.isConnected), focusLost: !active || active === document.body, framesLeft })
    if (step === 'wait') {
      framesLeft -= 1
      requestAnimationFrame(tick)
    } else if (step === 'rescue' && !focusSessionRow(sessionId)) {
      focusNeighbourSessionRow(sessionId)
    }
  }
  requestAnimationFrame(tick)
}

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
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const pendingFocus = useRef<{ file: string | null } | null>(null)
  const lastAsked = useRef<string | null>(null)

  const sorted = useMemo(() => sortNewestFirst(conversations), [conversations])
  // A delete's callbacks are closures from the render that confirmed it; the neighbour must come from the list as it is when the file goes.
  const liveList = useRef({ conversations: sorted, showAll })
  liveList.current = { conversations: sorted, showAll }

  const askedDeleteButton = () => {
    const file = lastAsked.current
    return file ? listRef.current?.querySelector<HTMLElement>(`${conversationSelector(file)} ${DELETE_BUTTON}`) : null
  }
  const reports = conversationDeleteReports({
    notifyError: notifyPersistentError,
    notifyFreed: notifyInfo,
    restoreFocus: () => askedDeleteButton()?.focus()
  })
  const remove = useConversationDelete(
    sessionId,
    idle,
    setConversations,
    (file) => {
      const row = listRef.current?.querySelector<HTMLElement>(conversationSelector(file))
      const active = document.activeElement
      // The delete runs in the background: only take focus when it was on the deleted row (or lost, or in the closing dialog).
      pendingFocus.current = planFocusAtRemoval(
        liveList.current,
        file,
        focusIsOnRowOrLost({
          rowPresent: Boolean(row),
          activeInRow: Boolean(row?.contains(active)),
          activeIsBody: active === document.body,
          activeInDeleteDialog: Boolean(active?.closest('[role="alertdialog"]'))
        })
      )
    },
    reports
  )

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

  // Only the confirm dialog pins the popover open (outside clicks would unmount it); a running delete reports from its own branches, so it may outlive the panel.
  const confirming = remove.target !== null
  useEffect(() => {
    onBusyChange(confirming)
    return () => onBusyChange(false)
  }, [confirming, onBusyChange])

  const blockedReason = conversationsBlockedReason({ idle, opening, switching })
  const run = (action: () => Promise<boolean>) => void runSwitch(action, { setSwitching, close: onClose, onSelect })

  return (
    <div ref={rootRef} {...STOP_AT_POPOVER}>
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
            const asked = askedDeleteButton()
            const content = rootRef.current?.closest('[data-slot="popover-content"]')
            const plan = dialogCloseFocus({
              askedButtonUsable: Boolean(asked) && asked!.getAttribute('aria-disabled') !== 'true',
              deleteInFlight: remove.deleting.size > 0,
              focusInPanel: Boolean(content?.contains(document.activeElement))
            })
            if (plan === 'asked-delete-button') asked!.focus()
            else if (plan === 'rescue') onClose()
          }}
        />
      )}
    </div>
  )
}

interface SessionVisibility {
  sessions: readonly SessionSummary[]
  deletingIds: ReadonlySet<string>
}

const shownOn = (state: SessionVisibility, sessionId: string): boolean => {
  const found = state.sessions.find((entry) => entry.id === sessionId)
  return found !== undefined && showsConversationsButton(found, state.deletingIds.has(sessionId))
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
  const { count, arm, beginOpen, report } = useConversationCount(sessionId, open)
  const busyRef = useRef(false)
  const switchedRef = useRef(false)
  const openRef = useRef(open)
  openRef.current = open
  const buttonRef: RefObject<HTMLButtonElement | null> = useRef(null)
  const contentRef: RefObject<HTMLDivElement | null> = useRef(null)

  useEffect(() => {
    if (armed) arm()
  }, [armed, arm])

  // The row's own rescue only covers focus inside the row; this panel is portaled, so its focus is stranded when the Session is deleted or archived.
  useEffect(
    () =>
      useSessionsStore.subscribe((state, prev) => {
        if (state.deletingIds === prev.deletingIds && state.sessions === prev.sessions) return
        const gone = buttonGoneUnderOpenPopover({ open: openRef.current, shownBefore: shownOn(prev, sessionId), shownNow: shownOn(state, sessionId) })
        if (gone) rescueFocusOnceUnmounted(sessionId, contentRef.current)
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
        // The confirm dialog keeps the list, and itself, mounted.
        if (!next && busyRef.current) return
        if (next) {
          setList(LOADING)
          switchedRef.current = false
          // Held before arming: the list that opens reads for itself, so opening must not issue a second read.
          beginOpen()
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
        ref={contentRef}
        {...POPOVER_PANEL_PROPS}
        aria-label={`Conversations of ${session.name}`}
        // A switch moves the user into the chat; any other close hands focus back to the History button.
        onCloseAutoFocus={(event) => {
          const switched = switchedRef.current
          switchedRef.current = false
          const chatFocusable = document.querySelector(`[data-session-pane="${CSS.escape(sessionId)}"]`) !== null
          if (focusAfterSwitch({ switched, chatFocusable }) !== 'chat') return
          event.preventDefault()
          focusSessionPane(sessionId)
        }}
      >
        <ConversationsPanel
          session={session}
          onClose={onClose}
          onSelect={() => {
            switchedRef.current = true
            onSelect()
          }}
          onListState={setList}
          onBusyChange={onBusyChange}
          onCount={report}
        />
      </PopoverContent>
    </Popover>
  )
}
