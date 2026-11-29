import { useState } from 'react'
import { MinusIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import type { GitChangesGroupKind } from '../../../../shared/model'
import type { DiscardRequest } from './useDiscardConfirm'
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
  onClear(): void
  onDiscard(request: DiscardRequest): void
}) {
  const [pending, setPending] = useState(false)
  if (group === 'conflicts') return null
  const staged = group === 'staged'

  async function run(): Promise<void> {
    if (pending) return
    setPending(true)
    try {
      if (await runPathAction(sessionId, staged ? 'unstage' : 'stage', paths, group)) onClear()
    } finally {
      setPending(false)
    }
  }

  return (
    <div role="toolbar" aria-label={`${paths.length} selected`} className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
      <span role="status" className="min-w-0 flex-1 truncate">{`${paths.length} selected`}</span>
      <Button variant="outline" size="sm" aria-disabled={pending || undefined} onClick={() => void run()}>
        {staged ? <MinusIcon aria-hidden /> : <PlusIcon aria-hidden />}
        {staged ? 'Unstage' : 'Stage'}
      </Button>
      <Button variant="outline" size="sm" onClick={() => onDiscard({ group, paths })}>
        <Trash2Icon aria-hidden />
        Discard
      </Button>
      <IconButton size="icon-xs" label="Clear selection" onClick={onClear} className="text-muted-foreground">
        <XIcon aria-hidden />
      </IconButton>
    </div>
  )
}
