import { useRef, useState } from 'react'
import { MinusIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import type { GitChangesGroupKind } from '../../../../shared/model'
import type { DiscardRequest } from './discard-request'
import { focusNearestGroupTrigger } from './focus'
import { runPathAction } from './git-path-actions'

/** The bar a multi-row selection opens (#1839 FR-321): the count, then Stage or Unstage, Discard and Clear. Never shown for Conflicts. */
export function GitSelectionBar({
  sessionId,
  group,
  paths,
  onClear,
  onDiscard
}: {
  sessionId: string
  group: GitChangesGroupKind
  paths: readonly string[]
  /** `acted` names the rows a finished action covered, so a late finish can tell the selection has moved on; the Clear button passes none. */
  onClear(acted?: readonly string[]): void
  onDiscard(request: DiscardRequest, returnFocus: () => void): void
}) {
  const [pending, setPending] = useState(false)
  const discardRef = useRef<HTMLButtonElement>(null)
  if (group === 'conflicts') return null
  const staged = group === 'staged'

  async function run(): Promise<void> {
    if (pending) return
    setPending(true)
    try {
      if (await runPathAction(sessionId, staged ? 'unstage' : 'stage', paths, group)) onClear(paths)
    } finally {
      setPending(false)
    }
  }

  const noun = `${paths.length} ${paths.length === 1 ? 'file' : 'files'}`
  return (
    <div role="toolbar" aria-label={`${paths.length} selected`} className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{`${paths.length} selected`}</span>
      <Button
        variant="outline"
        size="sm"
        aria-label={`${staged ? 'Unstage' : 'Stage'} ${noun}`}
        aria-disabled={pending || undefined}
        className="aria-disabled:opacity-50"
        onClick={() => void run()}
      >
        {staged ? <MinusIcon aria-hidden /> : <PlusIcon aria-hidden />}
        {staged ? 'Unstage' : 'Stage'}
      </Button>
      <Button
        ref={discardRef}
        variant="ghost-destructive"
        size="sm"
        aria-label={`Discard ${noun}`}
        onClick={() =>
          onDiscard({ group, paths }, () => {
            if (discardRef.current?.isConnected) discardRef.current.focus()
            else focusNearestGroupTrigger(sessionId, group)
          })
        }
      >
        <Trash2Icon aria-hidden />
        Discard
      </Button>
      <IconButton size="icon-xs" label="Clear selection" onClick={() => onClear()} className="text-muted-foreground">
        <XIcon aria-hidden />
      </IconButton>
    </div>
  )
}
