import type { Ref } from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SplitButton } from '@/components/ui/split-button'
import type { MergeMethod } from '../../../shared/github'
import { mergeActionModel, UPDATE_ENTRIES, type MergeEntryId, type UpdateMethod } from './merge-card-actions'

export interface MergeCardActionsProps {
  /** `mergeStateStatus` BEHIND; Update branch is offered only then (Away Mode decision on #1880). */
  behindBase: boolean
  allowedMergeMethods: readonly MergeMethod[]
  viewerDefaultMergeMethod: MergeMethod | null
  /** The pull request is a layer of a stack that `gh stack` can merge, so Merge offers only the stack merge. */
  stacked: boolean
  /** Merge is blocked: the button stays focusable (`aria-disabled`) and points at the card header's reason. */
  mergeDisabled: boolean
  /** Id of the header text that says why Merge is blocked. */
  reasonId?: string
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
  reasonId,
  updateBusy,
  onUpdateBranch,
  onMerge,
  mergeButtonRef
}: MergeCardActionsProps) {
  const { primary, entries } = mergeActionModel({ allowedMergeMethods, viewerDefaultMergeMethod, stacked })
  return (
    <div data-slot="merge-card-actions" className="flex flex-wrap items-center gap-2">
      {behindBase && (
        <div role="group" aria-label="Update branch" className="inline-flex">
          <SplitButton
            variant="outline"
            menuLabel="More update branch options"
            loading={updateBusy}
            onClick={() => onUpdateBranch('merge')}
            menu={UPDATE_ENTRIES.map((entry) => (
              <DropdownMenuItem key={entry.id} onSelect={() => onUpdateBranch(entry.id)}>
                {entry.label}
              </DropdownMenuItem>
            ))}
          >
            {updateBusy ? 'Updating branch' : 'Update branch'}
          </SplitButton>
        </div>
      )}
      <div role="group" aria-label="Merge" className="inline-flex">
        <SplitButton
          buttonRef={mergeButtonRef}
          menuLabel="More merge options"
          blocked={mergeDisabled || primary === null}
          describedBy={reasonId}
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
    </div>
  )
}
