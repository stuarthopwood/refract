import { PlusIcon } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, Ref } from 'react'
import { DialogError } from '@/components/DialogError'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { formatByteSize } from '@/lib/formatBytes'
import type { ConversationInfo } from '../../../shared/model'
import { stepRowIndex } from '../chat-nav/outlineModel'
import { CompactConversationRow } from '../chat/ConversationRow'
import { conversationTitle } from '../chat/conversationDelete'

/** The newest Conversations shown before "Show all (N)". */
const CONVERSATION_CAP = 5

const ROW_STEP_KEYS: readonly string[] = ['ArrowUp', 'ArrowDown', 'Home', 'End']
const ROW_SELECTOR = '[data-conversation-file]'
const OPEN_BUTTONS = `${ROW_SELECTOR} [data-choice-item]`

// The row geometry (marker edge, padding, height) comes from Button's `row` size, so these only add width and colour.
const ACTION_CLASS = 'w-full aria-disabled:opacity-50'
const STATUS_INSET_CLASS = 'border-l-2 border-transparent px-2'

/** The entries a collapsed-to-the-cap list shows, and how many are held back. The current one always stays visible, replacing the last slot when it falls beyond the cap. */
export function capConversations<T extends { isCurrent: boolean }>(conversations: readonly T[], showAll: boolean): { visible: readonly T[]; hidden: number } {
  if (showAll || conversations.length <= CONVERSATION_CAP) return { visible: conversations, hidden: 0 }
  const head = conversations.slice(0, CONVERSATION_CAP)
  const current = head.some((entry) => entry.isCurrent) ? undefined : conversations.find((entry) => entry.isCurrent)
  return { visible: current ? [...head.slice(0, CONVERSATION_CAP - 1), current] : head, hidden: conversations.length - CONVERSATION_CAP }
}

/** The file that takes focus once `deleted` is gone: its next neighbour, else the previous one, else none. */
export function fileAfterDelete(files: readonly string[], deleted: string): string | null {
  const index = files.indexOf(deleted)
  if (index === -1) return null
  return files[index + 1] ?? files[index - 1] ?? null
}

/** The first row Show all adds: the first file in `after` that `before` did not show. */
export function firstRevealedFile(before: readonly string[], after: readonly string[]): string | null {
  const shown = new Set(before)
  return after.find((file) => !shown.has(file)) ?? null
}

/** Which open button a roving-focus key lands on, or null when the key is not a step key or focus is not in a row. */
export function rowStepTarget(current: number, key: string, count: number): number | null {
  if (current === -1 || !ROW_STEP_KEYS.includes(key)) return null
  const target = stepRowIndex(current, key as 'ArrowUp' | 'ArrowDown' | 'Home' | 'End', count)
  return target === -1 ? null : target
}

interface InRow {
  closest(selector: string): unknown
}

/** The index of the open button in the same row as `target`, so a key pressed on the delete icon steps from its row; -1 outside every row. */
export function openButtonIndex(buttons: readonly InRow[], target: InRow): number {
  const row = target.closest(ROW_SELECTOR)
  return row ? buttons.findIndex((button) => button.closest(ROW_SELECTOR) === row) : -1
}

export interface SessionConversationListViewProps {
  sessionName: string
  loading: boolean
  error: string | null
  /** Newest first. */
  conversations: readonly ConversationInfo[]
  showAll: boolean
  /** Why no entry can be opened right now, or null when they can. */
  blockedReason: string | null
  deleting: ReadonlySet<string>
  /** The last delete's failure line, or empty; shown under New conversation so it appears while the popover is open. */
  deleteFailure: string
  listRef?: Ref<HTMLUListElement>
  onReload(): void
  onShowAll(): void
  onNew(): void
  onOpen(file: string): void
  onDelete(conversation: ConversationInfo): void
}

/** A Session's Conversations as the History popover's plain list: New conversation and its status line, the newest rows, then Show all. */
export function SessionConversationListView(props: SessionConversationListViewProps) {
  const { loading, error, conversations, showAll, blockedReason, deleting, deleteFailure } = props
  const reasonId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const newRef = useRef<HTMLButtonElement>(null)
  const revealedFrom = useRef<readonly string[] | null>(null)
  // A delete takes the failure line's height from the first moment it runs and keeps it until the user's next ask, switch or new
  // conversation, so a failure replaces a band that is already there and the rows do not move under the pointer.
  const [failureHeld, setFailureHeld] = useState(false)
  if (deleting.size > 0 && !failureHeld) setFailureHeld(true)
  const releaseFailure = () => setFailureHeld(false)
  const { visible, hidden } = capConversations(conversations, showAll)

  // Show all unmounts the button that has focus, so focus moves to the first row it adds in the same commit.
  useLayoutEffect(() => {
    const before = revealedFrom.current
    if (!before || !showAll) return
    revealedFrom.current = null
    const file = firstRevealedFile(before, conversations.map((conversation) => conversation.file))
    const row = file === null ? null : rootRef.current?.querySelector<HTMLElement>(`[data-conversation-file="${CSS.escape(file)}"] [data-choice-item]`)
    ;(row ?? newRef.current)?.focus()
  }, [showAll, conversations])

  function handleKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(OPEN_BUTTONS))
    const target = rowStepTarget(openButtonIndex(buttons, event.target as HTMLElement), event.key, buttons.length)
    if (target === null) return
    event.preventDefault()
    buttons[target]?.focus()
  }

  const showLoading = loading && conversations.length === 0
  // Space is held only while a line can appear, so an idle or loaded list has no blank band under New conversation.
  const reserveStatus = blockedReason !== null || showLoading
  const reserveFailure = failureHeld || deleting.size > 0 || deleteFailure !== ''

  return (
    <div ref={rootRef} data-testid="session-conversations" className="w-full divide-y divide-divider">
      <div className="sticky top-0 z-10 bg-menu-surface px-1">
        <Button
          ref={newRef}
          variant="ghost-menu"
          size="row"
          aria-disabled={blockedReason !== null || undefined}
          aria-describedby={blockedReason !== null ? reasonId : undefined}
          data-choice-item
          onClick={() => {
            if (blockedReason !== null) return
            releaseFailure()
            props.onNew()
          }}
          className={`${ACTION_CLASS} text-foreground`}
        >
          <PlusIcon aria-hidden className="size-4" />
          New conversation
        </Button>
        {/* A persistent live region so a status that appears later is announced; its children carry no role of their own. */}
        <div role="status" className={reserveStatus ? 'min-h-6' : undefined}>
          {blockedReason !== null ? (
            <InlineStatus density="compact" id={reasonId} className={STATUS_INSET_CLASS}>
              {blockedReason}
            </InlineStatus>
          ) : (
            showLoading && (
              <InlineStatus density="compact" className={STATUS_INSET_CLASS}>
                Loading conversations…
              </InlineStatus>
            )
          )}
        </div>
        {/* The alerts are their own live regions, so they sit beside the status region rather than inside it (a nested alert is announced twice). */}
        <div className={error ? `${STATUS_INSET_CLASS} flex items-start gap-2 py-1` : undefined}>
          <div className="min-w-0 flex-1">
            <DialogError message={error ? `Could not load conversations: ${error}.` : null} />
          </div>
          {error && (
            <Button
              variant="ghost-menu"
              size="xs"
              className="shrink-0 aria-disabled:opacity-50"
              aria-disabled={loading || undefined}
              onClick={() => {
                if (loading) return
                // Retry unmounts as soon as the reload clears the error.
                newRef.current?.focus()
                props.onReload()
              }}
            >
              Retry
            </Button>
          )}
        </div>
        <div className={reserveFailure ? `${STATUS_INSET_CLASS} min-h-6 py-1` : undefined}>
          <DialogError
            density="compact"
            message={deleteFailure || null}
            title={deleteFailure || undefined}
            className="min-w-0 break-words line-clamp-3"
          />
        </div>
      </div>
      {visible.length > 0 && (
        <ul ref={props.listRef} onKeyDown={handleKeyDown} className="flex flex-col gap-0 divide-y divide-divider">
          {visible.map((conversation) => (
            <CompactConversationRow
              key={conversation.file}
              conversation={conversation}
              title={conversationTitle(conversation)}
              size={formatByteSize(conversation.sizeBytes)}
              openDisabled={blockedReason !== null || conversation.isCurrent}
              deleting={deleting.has(conversation.file)}
              onOpen={(file) => {
                releaseFailure()
                props.onOpen(file)
              }}
              onDelete={(target) => {
                releaseFailure()
                props.onDelete(target)
              }}
              describedBy={blockedReason !== null ? reasonId : undefined}
              className="px-1"
            />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <div className="px-1">
          <Button
            variant="ghost-menu"
            size="row"
            data-choice-item
            onClick={() => {
              revealedFrom.current = visible.map((conversation) => conversation.file)
              props.onShowAll()
            }}
            className={`${ACTION_CLASS} text-muted-foreground tabular-nums`}
          >
            Show all ({conversations.length})
          </Button>
        </div>
      )}
    </div>
  )
}
