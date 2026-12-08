import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CheckIcon, TagIcon, XIcon } from 'lucide-react'
import { ActiveIndicatorBar } from '@/components/ActiveIndicatorBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import { InlineStatus } from '@/components/InlineStatus'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { ConversationTreeEntry } from '../../../shared/model'
import { MAX_TREE_INDENT, roleLabel } from './conversationTree'
import { messageSnippet } from './messageSnippet'

export interface ConversationTreeRowProps {
  entry: ConversationTreeEntry
  depth: number
  /** The entry the Conversation currently ends at. */
  isLeaf: boolean
  /** Rewind and Fork are refused while the agent works; `reasonId` names the text that says why. */
  actionsDisabled: boolean
  /** Labels are written through the live process, so they are refused on a Conversation that is not the current one; `reasonId` says why. */
  labelDisabled?: boolean
  reasonId: string | undefined
  /** The failure of this row's Rewind or Fork, shown on the action itself. */
  actionError: string | null
  onRewind(entry: ConversationTreeEntry): void
  onFork(entry: ConversationTreeEntry): void
  /** Resolves to the failure text, or null when the label saved. */
  onLabel(entry: ConversationTreeEntry, label: string): Promise<string | null>
}

function ConversationTreeRowView({ entry, depth, isLeaf, actionsDisabled, labelDisabled = false, reasonId, actionError, onRewind, onFork, onLabel }: ConversationTreeRowProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [labelError, setLabelError] = useState<string | null>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const errorId = useId()
  const who = roleLabel(entry.role)
  const preview = entry.text || `(${who} message without text)`
  const snippet = useMemo(() => messageSnippet(preview), [preview])
  const when = useMemo(() => (entry.timestamp ? new Date(entry.timestamp).toLocaleString() : null), [entry.timestamp])
  const shownError = labelError ?? actionError
  const actionDescribedBy = [actionsDisabled ? reasonId : undefined, actionError ? errorId : undefined].filter(Boolean).join(' ') || undefined

  // The edit button is replaced while editing, so focus is put back once it has remounted.
  useEffect(() => {
    if (editing || !restoreFocus.current) return
    restoreFocus.current = false
    editButtonRef.current?.focus()
  }, [editing])

  function startEditing() {
    if (labelDisabled) return
    setDraft(entry.label ?? '')
    setLabelError(null)
    setEditing(true)
  }

  function stopEditing() {
    restoreFocus.current = true
    setEditing(false)
    setLabelError(null)
  }

  async function save() {
    if (saving) return
    setSaving(true)
    const failure = await onLabel(entry, draft)
    setSaving(false)
    if (failure) setLabelError(failure)
    else stopEditing()
  }

  function guarded(action: (entry: ConversationTreeEntry) => void) {
    return () => {
      if (!actionsDisabled) action(entry)
    }
  }

  return (
    // drag-regions-allow: a list row inside the Conversations dialog, never under App.tsx's drag strip despite the `border-b` shape.
    <li
      data-slot="conversation-tree-row"
      data-entry-id={entry.id}
      aria-current={isLeaf ? 'true' : undefined}
      className="relative flex min-w-0 flex-col gap-1 border-b border-divider py-2 pr-2 last:border-b-0"
      style={{ paddingLeft: `${0.5 + Math.min(depth, MAX_TREE_INDENT) * 0.75}rem` }}
    >
      {isLeaf && <ActiveIndicatorBar />}
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{who}</span>
        {when && <span>{when}</span>}
        {isLeaf && <Badge variant="secondary">Current</Badge>}
        {entry.label && !editing && <Badge variant="outline">{entry.label}</Badge>}
      </div>
      <p className="line-clamp-2 text-sm [overflow-wrap:anywhere]">{preview}</p>
      {editing ? (
        <form
          data-slot="conversation-tree-label-form"
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
          onKeyDown={(event) => {
            // The dialog's own Escape handler is told to stand down for this form, so the edit is all that ends.
            if (event.key === 'Escape') stopEditing()
          }}
        >
          <Input
            autoFocus
            value={draft}
            aria-label={`Label for ${who} message: ${snippet}`}
            aria-describedby={labelError ? errorId : undefined}
            aria-invalid={labelError ? true : undefined}
            placeholder="Label (empty removes it)"
            onChange={(event) => setDraft(event.target.value)}
          />
          <IconButton label="Save label" type="submit" aria-disabled={saving} className="aria-disabled:opacity-50">
            <CheckIcon />
          </IconButton>
          <IconButton label="Cancel label edit" onClick={stopEditing}>
            <XIcon />
          </IconButton>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            aria-disabled={actionsDisabled}
            aria-describedby={actionDescribedBy}
            aria-label={`Rewind to here: ${snippet}`}
            className={cn(actionsDisabled && 'opacity-50')}
            data-action="rewind"
            onClick={guarded(onRewind)}
          >
            Rewind to here
          </Button>
          <Button
            variant="ghost"
            size="xs"
            aria-disabled={actionsDisabled}
            aria-describedby={actionDescribedBy}
            aria-label={`Fork from here: ${snippet}`}
            className={cn(actionsDisabled && 'opacity-50')}
            onClick={guarded(onFork)}
          >
            Fork from here
          </Button>
          <IconButton
            ref={editButtonRef}
            label={`${entry.label ? 'Edit' : 'Add'} label for ${who} message: ${snippet}`}
            aria-disabled={labelDisabled}
            aria-describedby={labelDisabled ? reasonId : undefined}
            className={cn(labelDisabled && 'opacity-50')}
            onClick={startEditing}
          >
            <TagIcon />
          </IconButton>
        </div>
      )}
      {shownError && (
        <InlineStatus tone="error" density="compact" id={errorId} className="p-0">
          {shownError}
        </InlineStatus>
      )}
    </li>
  )
}

export const ConversationTreeRow = memo(ConversationTreeRowView)
