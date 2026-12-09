import { PlusIcon } from 'lucide-react'
import { useId } from 'react'
import type { ReactNode, Ref } from 'react'
import { Button } from '@/components/ui/button'
import { formatByteSize } from '@/lib/formatBytes'
import { cn } from '@/lib/utils'
import type { ConversationInfo } from '../../../shared/model'
import { CompactConversationRow } from '../chat/ConversationRow'
import { conversationTitle } from '../chat/conversationDelete'

/** The newest Conversations shown before "Show all (N)". */
const CONVERSATION_CAP = 5

const ACTION_CLASS = 'h-7 min-w-0 flex-1 justify-start gap-2 rounded-none px-2 text-xs text-muted-foreground aria-disabled:opacity-50'

/** The entries a collapsed-to-the-cap list shows, and how many are held back. */
export function capConversations<T>(conversations: readonly T[], showAll: boolean): { visible: readonly T[]; hidden: number } {
  if (showAll || conversations.length <= CONVERSATION_CAP) return { visible: conversations, hidden: 0 }
  return { visible: conversations.slice(0, CONVERSATION_CAP), hidden: conversations.length - CONVERSATION_CAP }
}

/** The file that takes focus once `deleted` is gone: its next neighbour, else the previous one, else none. */
export function fileAfterDelete(files: readonly string[], deleted: string): string | null {
  const index = files.indexOf(deleted)
  if (index === -1) return null
  return files[index + 1] ?? files[index - 1] ?? null
}

function ActionEntry({ onClick, disabled, note, describedBy, children }: { onClick(): void; disabled?: boolean; note?: ReactNode; describedBy?: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-center px-1">
      {note}
      <Button
        variant="ghost"
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? describedBy : undefined}
        data-choice-item
        onClick={() => {
          if (!disabled) onClick()
        }}
        className={cn(ACTION_CLASS, note !== undefined && 'flex-none')}
      >
        {children}
      </Button>
    </li>
  )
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
  listRef?: Ref<HTMLUListElement>
  onReload(): void
  onShowAll(): void
  onNew(): void
  onOpen(file: string): void
  onDelete(conversation: ConversationInfo): void
}

/** A Session's Conversations as the History popover's plain list: New conversation, the newest rows, then Show all or the load error. */
export function SessionConversationListView(props: SessionConversationListViewProps) {
  const { sessionName, loading, error, conversations, showAll, blockedReason, deleting } = props
  const reasonId = useId()
  const { visible, hidden } = capConversations(conversations, showAll)
  return (
    <div data-testid="session-conversations" className="w-full">
      {loading && (
        <p role="status" className="px-2 pb-1 text-xs text-muted-foreground">
          Loading conversations…
        </p>
      )}
      {blockedReason && (
        <p id={reasonId} className="px-2 pb-1 text-xs text-muted-foreground">
          {blockedReason}
        </p>
      )}
      <ul ref={props.listRef} aria-label={`Conversations of ${sessionName}`} className="flex flex-col gap-0">
        <ActionEntry onClick={props.onNew} disabled={blockedReason !== null} describedBy={reasonId}>
          <PlusIcon aria-hidden className="size-4" />
          New conversation
        </ActionEntry>
        {visible.map((conversation) => (
          <CompactConversationRow
            key={conversation.file}
            conversation={conversation}
            title={conversationTitle(conversation)}
            size={formatByteSize(conversation.sizeBytes)}
            openDisabled={blockedReason !== null || conversation.isCurrent}
            deleting={deleting.has(conversation.file)}
            onOpen={props.onOpen}
            onDelete={props.onDelete}
            describedBy={reasonId}
            className="px-1"
          />
        ))}
        {hidden > 0 && <ActionEntry onClick={props.onShowAll}>Show all ({conversations.length})</ActionEntry>}
        {error && (
          <ActionEntry
            onClick={props.onReload}
            note={
              <span role="alert" className="min-w-0 flex-1 truncate px-2 text-xs text-muted-foreground">
                Could not load conversations: {error}.
              </span>
            }
          >
            Retry
          </ActionEntry>
        )}
      </ul>
    </div>
  )
}
