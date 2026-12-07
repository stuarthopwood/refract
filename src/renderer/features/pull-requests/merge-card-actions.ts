import type { MergeMethod } from '../../../shared/github'
import { initialMergeMethod } from './merge-method'

/** `stack` is the one entry a stacked pull request offers: `gh stack merge`, which carries the layers under it. */
export type MergeEntryId = MergeMethod | 'stack'

export interface MergeEntry {
  id: MergeEntryId
  label: string
}

/** GitHub's own order and wording, so the menu reads like the merge box people already know. */
const MERGE_ENTRIES: readonly (MergeEntry & { id: MergeMethod })[] = [
  { id: 'squash', label: 'Squash and merge' },
  { id: 'merge', label: 'Create a merge commit' },
  { id: 'rebase', label: 'Rebase and merge' }
]

const STACK_ENTRY: MergeEntry = { id: 'stack', label: 'Merge stack' }

export interface MergeActionModel {
  /** What the primary button does; null when the repository allows no method, so Merge cannot run. */
  primary: MergeEntry | null
  /** The menu; one entry or none means the button stands alone. */
  entries: MergeEntry[]
}

export function mergeActionModel(input: {
  allowedMergeMethods: readonly MergeMethod[]
  viewerDefaultMergeMethod: MergeMethod | null
  stacked: boolean
}): MergeActionModel {
  if (input.stacked) return { primary: STACK_ENTRY, entries: [STACK_ENTRY] }
  const entries = MERGE_ENTRIES.filter((entry) => input.allowedMergeMethods.includes(entry.id))
  const method = initialMergeMethod([...input.allowedMergeMethods], input.viewerDefaultMergeMethod)
  return { primary: entries.find((entry) => entry.id === method) ?? entries[0] ?? null, entries }
}

/** The method the Merge dialog opens on for a chosen entry; the stack merge carries no method, so the dialog picks its own. */
export function dialogMethodForEntry(entry: MergeEntryId): MergeMethod | null {
  return entry === 'stack' ? null : entry
}

export type UpdateMethod = 'merge' | 'rebase'

export const UPDATE_ENTRIES: readonly { id: UpdateMethod; label: string }[] = [
  { id: 'merge', label: 'Update with a merge commit' },
  { id: 'rebase', label: 'Update with rebase' }
]
