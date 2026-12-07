import { useLayoutEffect, useRef } from 'react'
import { RotateCwIcon, TriangleAlertIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { focusNeighbourSessionRow } from '@/lib/focus'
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

/** The row's `role=status` text while a delete left residue or its Retry runs; null when neither applies. */
export function residueStatusText(
  sessionName: string,
  state: { incomplete: boolean; retrying: boolean; failedAgain: boolean }
): string | null {
  if (state.retrying) return `Retrying delete of ${sessionName}`
  if (!state.incomplete) return null
  return state.failedAgain ? `Delete failed again for ${sessionName}` : `Delete incomplete for ${sessionName}`
}

/**
 * Sits beside the row, not inside its open button: a button cannot hold a button. It stays mounted
 * and aria-disabled while `retrying`, so focus is not lost; if it unmounts holding focus (the delete
 * went through), focus moves to a neighbouring row instead of falling to the page.
 */
export function DeleteResidueRetry({
  sessionId,
  sessionName,
  retrying = false,
  onRetry,
  className
}: {
  sessionId: string
  sessionName: string
  retrying?: boolean
  onRetry: () => void
  className?: string
}) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = ref.current
    return () => {
      if (button && document.activeElement === button) focusNeighbourSessionRow(sessionId)
    }
  }, [sessionId])
  return (
    <Button
      ref={ref}
      size="xs"
      variant="ghost"
      loading={retrying}
      aria-label={`Retry deleting ${sessionName}`}
      className={className}
      onClick={onRetry}
    >
      {!retrying && <RotateCwIcon aria-hidden data-icon="inline-start" />}
      Retry
    </Button>
  )
}
