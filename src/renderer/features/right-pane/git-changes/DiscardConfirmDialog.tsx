import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import type { DiscardGroup, DiscardRequest } from './useDiscardConfirm'

const plural = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`

function consequence(group: DiscardGroup, count: number): string {
  if (group === 'untracked') return `This deletes ${plural(count)} from disk.`
  if (group === 'staged') return `This unstages ${plural(count)} and resets ${count === 1 ? 'it' : 'them'} to the last commit, dropping your edits.`
  return `This drops your edits to ${plural(count)} and restores ${count === 1 ? 'it' : 'them'} to the last committed version.`
}

/** The one confirmation every discard path shares: kebab, selection bar, folder header, Discard all, Explorer (#1839 FR-323). */
export function DiscardConfirmDialog({
  pending,
  busy,
  onCancel,
  onConfirm,
  onCloseAutoFocus
}: {
  pending: DiscardRequest | null
  busy: boolean
  onCancel(): void
  onConfirm(): void
  onCloseAutoFocus(): boolean | void
}) {
  const count = pending ? pending.paths.length + (pending.rest ?? []).reduce((sum, part) => sum + part.paths.length, 0) : 0
  const mixed = (pending?.rest?.length ?? 0) > 0
  return (
    <ConfirmAlertDialog
      open={pending !== null}
      busy={busy}
      tone="destructive"
      title={`Discard ${plural(count)}?`}
      description={
        pending
          ? `${mixed ? `This drops your edits to ${plural(count)}; untracked files are deleted from disk.` : consequence(pending.group, count)} This cannot be undone.`
          : ''
      }
      confirmLabel="Discard"
      busyLabel="Discarding…"
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
