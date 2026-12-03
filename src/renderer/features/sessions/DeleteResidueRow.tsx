import { RotateCwIcon, TriangleAlertIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { describeResidue, type DeleteResidue } from '../../../shared/ipc-worktree-hygiene'

/** Line 2 of a Session row whose delete left something behind (FR-557): an icon and words, never colour alone. */
export function DeleteResidueLine({ residue, className }: { residue: readonly DeleteResidue[]; className?: string }) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1 text-xs', className)}>
      <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
      <span className="truncate">Delete incomplete: {describeResidue(residue)}</span>
    </span>
  )
}

/** Sits beside the row, not inside its open button: a button cannot hold a button. */
export function DeleteResidueRetry({ sessionName, onRetry, className }: { sessionName: string; onRetry: () => void; className?: string }) {
  return (
    <Button size="xs" variant="ghost" aria-label={`Retry deleting ${sessionName}`} className={className} onClick={onRetry}>
      <RotateCwIcon aria-hidden data-icon="inline-start" />
      Retry
    </Button>
  )
}
