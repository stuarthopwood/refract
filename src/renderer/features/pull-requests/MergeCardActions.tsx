import type { Ref } from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SplitButton } from '@/components/ui/split-button'
import { Spinner } from '@/components/ui/spinner'
import type { MergeMethod } from '../../../shared/github'
import { mergeActionModel, UPDATE_ENTRIES, type MergeEntryId, type UpdateMethod } from './merge-card-actions'

export interface MergeCardActionsProps {
  /** `mergeStateStatus` BEHIND; Update branch is offered only then (Away Mode decision on #1880). */
  behindBase: boolean
  allowedMergeMethods: readonly MergeMethod[]
  viewerDefaultMergeMethod: MergeMethod | null
  /** The pull request is a layer of a stack that `gh stack` can merge, so Merge offers only the stack merge. */
  stacked: boolean
  /** Merge is blocked (the card header says why); a disabled button is not focusable, so the reason stays visible text. */
  mergeDisabled: boolean
  updateBusy: boolean
  onUpdateBranch(method: UpdateMethod): void
  onMerge(entry: MergeEntryId): void
  /** Points at the Merge button so the Merge dialog returns focus to it. */
  mergeButtonRef?: Ref<HTMLButtonElement>
}

/** The card's two split buttons: Update branch (merge by default, rebase in the menu) and Merge. */
export function MergeCardActions({
  behindBase,
  allowedMergeMethods,
  viewerDefaultMergeMethod,
  stacked,
  mergeDisabled,
  updateBusy,
  onUpdateBranch,
  onMerge,
  mergeButtonRef
}: MergeCardActionsProps) {
  const { primary, entries } = mergeActionModel({ allowedMergeMethods, viewerDefaultMergeMethod, stacked })
  return (
    <div data-slot="merge-card-actions" className="flex flex-wrap items-center gap-2">
      {behindBase && (
        <SplitButton
          variant="outline"
          menuLabel="More update branch options"
          disabled={updateBusy}
          onClick={() => onUpdateBranch('merge')}
          menu={UPDATE_ENTRIES.map((entry) => (
            <DropdownMenuItem key={entry.id} onSelect={() => onUpdateBranch(entry.id)}>
              {entry.label}
            </DropdownMenuItem>
          ))}
        >
          {updateBusy && <Spinner aria-hidden />}
          {updateBusy ? 'Updating branch' : 'Update branch'}
        </SplitButton>
      )}
      <SplitButton
        buttonRef={mergeButtonRef}
        menuLabel="More merge options"
        disabled={mergeDisabled || primary === null}
        onClick={() => primary && onMerge(primary.id)}
        menu={
          entries.length > 1
            ? entries.map((entry) => (
                <DropdownMenuItem key={entry.id} onSelect={() => onMerge(entry.id)}>
                  {entry.label}
                </DropdownMenuItem>
              ))
            : undefined
        }
      >
        {primary?.label ?? 'Merge'}
      </SplitButton>
    </div>
  )
}
