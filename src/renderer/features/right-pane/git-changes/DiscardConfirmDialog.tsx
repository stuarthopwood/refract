import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { discardCount, discardParts, type DiscardGroup, type DiscardRequest } from './discard-request'

const plural = (count: number): string => `${count} ${count === 1 ? 'file' : 'files'}`

function consequence(group: DiscardGroup, count: number): string {
  if (group === 'untracked') return `This deletes ${count === 1 ? 'it' : 'them'} from disk.`
  if (group === 'staged') return `This unstages ${count === 1 ? 'it' : 'them'} and resets ${count === 1 ? 'it' : 'them'} to the last commit, dropping your edits.`
  return `This drops your edits and restores ${count === 1 ? 'it' : 'them'} to the last committed version.`
}

export interface DiscardCopy {
  title: string
  description: string
  confirmLabel: string
  busyLabel: string
}

/** The wording for one confirmation: an untracked-only discard says "Delete" because that is what happens to the file. */
export function discardCopy(request: DiscardRequest): DiscardCopy {
  const parts = discardParts(request).filter((part) => part.paths.length > 0)
  const total = discardCount(request)
  const warning = 'This cannot be undone.'
  const [only] = parts
  if (parts.length === 1 && only) {
    const name = only.paths.length === 1 ? only.paths[0] : null
    if (only.group === 'untracked') {
      return {
        title: name ? `Delete untracked file ${name}?` : `Delete ${total} untracked files?`,
        description: `${consequence(only.group, total)} ${warning}`,
        confirmLabel: 'Delete',
        busyLabel: 'Deleting…'
      }
    }
    const what = only.group === 'staged' ? 'staged changes' : 'changes'
    return {
      title: name ? `Discard ${what} to ${name}?` : `Discard ${plural(total)}?`,
      description: `${consequence(only.group, total)} ${warning}`,
      confirmLabel: 'Discard',
      busyLabel: 'Discarding…'
    }
  }
  const untracked = parts.filter((part) => part.group === 'untracked').reduce((sum, part) => sum + part.paths.length, 0)
  const edited = total - untracked
  const clauses = [
    edited > 0 ? `drops your edits to ${plural(edited)}` : null,
    untracked > 0 ? `deletes ${untracked} untracked ${untracked === 1 ? 'file' : 'files'} from disk` : null
  ].filter((clause): clause is string => clause !== null)
  return {
    title: `Discard ${plural(total)}?`,
    description: `This ${clauses.join(' and ')}. ${warning}`,
    confirmLabel: 'Discard',
    busyLabel: 'Discarding…'
  }
}

/** The one confirmation every discard path shares: kebab, selection bar, folder header, Discard all, Explorer (#1839 FR-323). */
export function DiscardConfirmDialog({
  pending,
  busy,
  error,
  onCancel,
  onConfirm,
  onCloseAutoFocus
}: {
  pending: DiscardRequest | null
  busy: boolean
  error: string | null
  onCancel(): void
  onConfirm(): void
  onCloseAutoFocus(): boolean | void
}) {
  const copy = pending ? discardCopy(pending) : { title: '', description: '', confirmLabel: 'Discard', busyLabel: 'Discarding…' }
  return (
    <ConfirmAlertDialog
      open={pending !== null}
      busy={busy}
      tone="destructive"
      title={copy.title}
      description={copy.description}
      confirmLabel={copy.confirmLabel}
      busyLabel={copy.busyLabel}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
