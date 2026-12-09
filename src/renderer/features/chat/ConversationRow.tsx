import { memo, useId, useMemo, type KeyboardEvent } from 'react'
import { Trash2Icon } from 'lucide-react'
import { ActiveIndicatorBar } from '@/components/ActiveIndicatorBar'
import { Badge } from '@/components/ui/badge'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { RelativeTime, formatFullDateTime } from '@/components/relative-time'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatByteSize } from '@/lib/formatBytes'
import { cn } from '@/lib/utils'
import type { ConversationInfo } from '../../../shared/model'
import { conversationTitle } from './conversationDelete'

export const SWITCH_BLOCKED_REASON = 'Switching is unavailable while the agent is working.'
export const DELETING_REASON = 'This Conversation is being deleted.'

const ROW_TOOLTIP_CLASS = 'flex-col items-start [overflow-wrap:anywhere] max-w-[min(20rem,var(--radix-tooltip-content-available-width))]'

export type RowStepKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'
const STEP_KEYS: readonly string[] = ['ArrowDown', 'ArrowUp', 'Home', 'End']

interface ConversationRowProps {
  conversation: ConversationInfo
  /** Switching is blocked (the agent is working or a switch is running). The current Conversation has no Open button at all. */
  openDisabled: boolean
  deleting: boolean
  /** The Conversation whose tree the dialog shows; independent of which one is current. */
  selected: boolean
  /** Stable callbacks taking the row's own data, so a list update only re-renders the rows that changed. */
  onOpen(file: string): void
  onSelect(file: string): void
  /** Moves the selection (and focus) to the row the key points at; the dialog owns the list order. */
  onStep(file: string, key: RowStepKey): void
  onDelete(conversation: ConversationInfo): void
}

export const ConversationRow = memo(function ConversationRow({ conversation, openDisabled, deleting, selected, onOpen, onSelect, onStep, onDelete }: ConversationRowProps) {
  const title = conversationTitle(conversation)
  const created = useMemo(() => formatFullDateTime(conversation.createdAt), [conversation.createdAt])
  const size = formatByteSize(conversation.sizeBytes)
  const reasonId = useId()
  const detailId = useId()
  const blocked = openDisabled || deleting

  // A click only selects; Enter is the keyboard way to open, so it must not also fire the click the browser derives from it.
  function handleKeyDown(event: KeyboardEvent) {
    if (STEP_KEYS.includes(event.key)) {
      event.preventDefault()
      onStep(conversation.file, event.key as RowStepKey)
    } else if (event.key === 'Enter' && !conversation.isCurrent) {
      event.preventDefault()
      if (blocked) onSelect(conversation.file)
      else onOpen(conversation.file)
    }
  }
  return (
    // drag-regions-allow: a list row inside the Conversations dialog, never under App.tsx's drag strip despite the `border-b` shape.
    <li data-conversation-file={conversation.file} className="relative flex min-w-0 items-center gap-1 border-b border-divider last:border-b-0">
      {selected && <ActiveIndicatorBar />}
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined}>
          <Button
            variant="ghost"
            aria-pressed={selected}
            aria-label={`Select ${title}`}
            aria-describedby={detailId}
            aria-current={conversation.isCurrent}
            onClick={() => onSelect(conversation.file)}
            onKeyDown={handleKeyDown}
            data-choice-item
            className="h-auto min-w-0 flex-1 flex-col items-stretch justify-start gap-0 rounded-none border-0 px-2 py-2 text-left whitespace-normal aria-pressed:bg-muted aria-pressed:font-semibold forced-colors:aria-pressed:border-2 forced-colors:aria-pressed:border-[Highlight]"
          >
            <span className="flex items-baseline gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <RelativeTime value={conversation.createdAt} focusable={false} className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground" />
            </span>
            <span className="flex min-w-0 items-center gap-2 text-xs font-normal text-muted-foreground">
              {conversation.isCurrent && <Badge variant="secondary">Current</Badge>}
              <span className="shrink-0 tabular-nums">{deleting ? 'Deleting…' : size}</span>
              {conversation.preview && <span className="min-w-0 truncate">{conversation.preview}</span>}
            </span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={22} collisionPadding={8} className={ROW_TOOLTIP_CLASS}>
          <p>{title}</p>
          <p className="tabular-nums text-muted-foreground">
            {created} · {size}
          </p>
          {conversation.preview && <p className="text-muted-foreground">{conversation.preview}</p>}
        </TooltipContent>
      </Tooltip>
      {!conversation.isCurrent && (
        <>
          <Button
            variant="ghost"
            size="xs"
            aria-label={`Open ${title}`}
            aria-disabled={blocked}
            aria-describedby={blocked ? reasonId : undefined}
            className="aria-disabled:opacity-50"
            data-action="open"
            onClick={() => {
              if (!blocked) onOpen(conversation.file)
            }}
          >
            Open
          </Button>
          {blocked && (
            <span id={reasonId} className="sr-only">
              {deleting ? DELETING_REASON : SWITCH_BLOCKED_REASON}
            </span>
          )}
        </>
      )}
      <IconButton variant="ghost-destructive" label={`Delete ${title}, ${created}`} aria-disabled={deleting} className="aria-disabled:opacity-50" onClick={() => !deleting && onDelete(conversation)}>
        <Trash2Icon />
      </IconButton>
      <span id={detailId} className="sr-only">
        {[created, size, conversation.preview].filter(Boolean).join(' · ')}
      </span>
    </li>
  )
})

interface CompactConversationRowProps {
  conversation: ConversationInfo
  /** Already formatted by the caller, so a list update re-renders only the rows whose text changed. */
  title: string
  size: string
  openDisabled: boolean
  deleting: boolean
  onOpen(file: string): void
  onDelete(conversation: ConversationInfo): void
  /** The id of the element that says why opening is blocked. */
  describedBy?: string
  className?: string
}

/** One-line variant for the Session row's nested list: title, current marker, size, short age and a delete button. The created date stays in the tooltip and the delete dialog. */
export const CompactConversationRow = memo(function CompactConversationRow({
  conversation,
  title,
  size,
  openDisabled,
  deleting,
  onOpen,
  onDelete,
  describedBy,
  className
}: CompactConversationRowProps) {
  const blocked = openDisabled || deleting
  const created = useMemo(() => formatFullDateTime(conversation.createdAt), [conversation.createdAt])
  return (
    <li data-conversation-file={conversation.file} className={cn('flex min-w-0 items-center gap-1', className)}>
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined} pointerOnly>
          <Button
            variant="ghost-menu"
            size="row"
            // The current row is disabled because it is already open, not for the blocked reason.
            aria-describedby={blocked && !conversation.isCurrent ? describedBy : undefined}
            aria-disabled={blocked}
            aria-current={conversation.isCurrent}
            onClick={() => {
              if (!blocked) onOpen(conversation.file)
            }}
            data-choice-item
            className="min-w-0 flex-1 text-left focus-visible:border-ring aria-disabled:opacity-50 aria-[current=true]:border-l-active-indicator aria-[current=true]:opacity-100"
          >
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {conversation.isCurrent && <Badge variant="secondary">Current</Badge>}
            <span className="min-w-14 shrink-0 text-right tabular-nums text-muted-foreground">{size}</span>
            {deleting ? (
              <span className="min-w-14 shrink-0 text-right tabular-nums text-muted-foreground">Deleting…</span>
            ) : (
              <RelativeTime short value={conversation.createdAt} focusable={false} nativeTitle={false} className="min-w-14 shrink-0 text-right font-normal tabular-nums text-muted-foreground" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={22} collisionPadding={8} className={ROW_TOOLTIP_CLASS}>
          <p>{title}</p>
          <p className="tabular-nums text-muted-foreground">
            {created} · {size}
          </p>
        </TooltipContent>
      </Tooltip>
      <IconButton
        variant="ghost-destructive-muted"
        label={`Delete ${title}, ${created}`}
        aria-disabled={deleting}
        className="aria-disabled:opacity-50"
        onClick={() => !deleting && onDelete(conversation)}
      >
        <Trash2Icon />
      </IconButton>
    </li>
  )
})
