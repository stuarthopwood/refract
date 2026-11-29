import { useRef, useState, type ReactNode } from 'react'
import { MinusIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { IconButton } from '@/components/IconButton'
import { GroupHeaderRow, GroupHeaderTrigger, HEADER_ACTION_BUTTON_CLASS } from '@/features/sessions/GroupHeader'
import { cn } from '@/lib/utils'
import type { GitChangesFileEntry, GitChangesGroupKind } from '../../../../shared/model'
import { focusNearestGroupTrigger } from './focus'
import { runPathAction } from './git-path-actions'
import type { DiscardRequest } from './discard-request'

/** A folder inside one group (#1839 FR-322): stage, unstage or discard exactly the files listed under it, never the folder itself. */
export function GitChangesFolderHeader({
  sessionId,
  group,
  folder,
  entries,
  open,
  onOpenChange,
  onDiscard,
  children
}: {
  sessionId: string
  group: GitChangesGroupKind
  folder: string
  entries: readonly GitChangesFileEntry[]
  open: boolean
  onOpenChange(open: boolean): void
  onDiscard(request: DiscardRequest, returnFocus: () => void): void
  children: ReactNode
}) {
  const discardRef = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState(false)
  const paths = entries.map((entry) => entry.path)
  const staged = group === 'staged'

  async function runStageOrUnstage(): Promise<void> {
    if (pending) return
    setPending(true)
    try {
      await runPathAction(sessionId, staged ? 'unstage' : 'stage', paths, group)
    } finally {
      setPending(false)
    }
  }

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <GroupHeaderRow>
        <GroupHeaderTrigger label={folder} title={folder} count={entries.length} />
        {group !== 'conflicts' && (
          <>
            <IconButton
              size="icon-xs"
              label={`${staged ? 'Unstage' : 'Stage'} folder ${folder}`}
              aria-disabled={pending || undefined}
              className={cn('shrink-0 aria-disabled:opacity-50', HEADER_ACTION_BUTTON_CLASS)}
              onClick={() => void runStageOrUnstage()}
            >
              {staged ? <MinusIcon aria-hidden /> : <PlusIcon aria-hidden />}
            </IconButton>
            <IconButton
              ref={discardRef}
              size="icon-xs"
              label={`Discard folder changes in ${folder}`}
              className={cn('shrink-0', HEADER_ACTION_BUTTON_CLASS)}
              onClick={() =>
                onDiscard({ group, paths }, () => {
                  if (discardRef.current?.isConnected) discardRef.current.focus()
                  else focusNearestGroupTrigger(sessionId, group)
                })
              }
            >
              <Trash2Icon aria-hidden />
            </IconButton>
          </>
        )}
      </GroupHeaderRow>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  )
}
