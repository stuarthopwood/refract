// Spec 018 slice 1 (issue #464), User Story 1: one of the four fixed groups (Conflicts/Staged/
// Changes/Untracked), rendered through `GroupHeaderTrigger` exactly (leading chevron, trailing
// `(N)` count, research.md decision 9) plus its own bulk action (Stage all / Unstage all) --
// Conflicts gets no bulk action at all (a developer resolves a conflict per-file, matching
// `ipc/git_changes.rs`'s own bulk handlers, which already exclude it server-side).
import { useEffect, useRef, useState } from 'react'
import { MinusIcon, PlusIcon, Trash2Icon, type LucideIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/IconButton'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { GroupHeaderRow, GroupHeaderTrigger, HEADER_ACTION_BUTTON_CLASS } from '@/features/sessions/GroupHeader'
import { cn } from '@/lib/utils'
import type { GitChangesFileEntry, GitChangesGroupKind } from '../../../../shared/model'
import type { RowActivation } from '../file-explorer/row-open'
import { GitChangesFileRow, type SelectIntent } from './GitChangesFileRow'
import { GitChangesFolderHeader } from './GitChangesFolderHeader'
import { GitSelectionBar } from './GitSelectionBar'
import { GROUP_LABELS } from './diff-group-label'
import { focusGitRowInGroup, focusNearestGroupTrigger } from './focus'
import { clickRow, extend, isReplacedSelection, isSelected, range, toggle, type GitSelection } from './git-selection'
import { folderKey, groupByFolder } from './group-by-folder'
import type { DiscardRequest } from './discard-request'

const BULK_ACTION: Record<GitChangesGroupKind, { label: string; icon: LucideIcon } | null> = {
  conflicts: null,
  staged: { label: 'Unstage all', icon: MinusIcon },
  changes: { label: 'Stage all', icon: PlusIcon },
  untracked: { label: 'Stage all', icon: PlusIcon }
}

export function GitChangesGroup({
  kind,
  entries,
  sessionId,
  open,
  folderOpen,
  selection,
  onOpenChange,
  onOpenDiff,
  onSelectionChange,
  onDiscard
}: {
  kind: GitChangesGroupKind
  entries: GitChangesFileEntry[]
  sessionId: string
  open: boolean
  /** A key absent from the map is open (see `folderKey`). */
  folderOpen: Record<string, boolean>
  selection: GitSelection
  onOpenChange: (open: boolean) => void
  onOpenDiff: (entry: GitChangesFileEntry, group: GitChangesGroupKind, activation?: RowActivation) => void
  onSelectionChange(next: GitSelection): void
  onDiscard(request: DiscardRequest, returnFocus: () => void): void
}) {
  const label = GROUP_LABELS[kind]
  const bulk = BULK_ACTION[kind]
  const bulkAccessibleName = bulk ? `${bulk.label} in ${label}` : null
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    triggerRef.current?.setAttribute('data-git-group-trigger', kind)
  }, [kind])
  // Item 3 (#1101): same local-state, set-before/clear-in-`finally` in-flight pattern as
  // `GitChangesFileRow.tsx`'s own per-row `actionPending` (mirrors the Commit button's
  // `committing`, the state-location convention #1093's own Low item flags for that button).
  const [bulkPending, setBulkPending] = useState(false)

  async function runBulkAction(): Promise<void> {
    if (bulkPending || !bulk) return
    setBulkPending(true)
    // Item 3 (#1101): the existing app-level `role="status"` region (`chatAreaAnnouncer.ts`) covers
    // the screen-reader side of the in-progress state -- no new live region.
    useChatAreaAnnouncer.getState().announce(`${bulkAccessibleName}…`)
    try {
      const result =
        kind === 'staged'
          ? await useGitChangesStore.getState().unstageAll(sessionId)
          // `bulk` (and therefore this button) only ever renders for 'changes'/'untracked'
          // (BULK_ACTION above has no entry for 'conflicts'), so this narrowing is exhaustive in
          // practice.
          : kind === 'changes' || kind === 'untracked'
            ? await useGitChangesStore.getState().stageAll(sessionId, kind)
            : null
      if (result === null) return
      if (result.ok) {
        useChatAreaAnnouncer.getState().announce(`${bulkAccessibleName} done`)
        focusNearestGroupTrigger(sessionId, kind)
      }
    } finally {
      setBulkPending(false)
    }
  }

  const discardAllRef = useRef<HTMLButtonElement>(null)
  const buckets = groupByFolder(entries)
  // Rows in the order they are drawn, so Shift+click and Shift+Arrow never span a collapsed folder.
  const visiblePaths = buckets.flatMap((bucket) =>
    bucket.folder === '' || (folderOpen[folderKey(kind, bucket.folder)] ?? true) ? bucket.entries.map((entry) => entry.path) : []
  )
  const visibleSet = new Set(visiblePaths)
  // Collapsing a folder hides its rows, so they leave the count and every action but stay remembered for when it reopens.
  const selectedHere = selection.group === kind ? selection.paths.filter((path) => visibleSet.has(path)) : []

  // The Stage/Unstage that calls `clearSelection` resolves after its refresh, so by then this render's `selection` is stale.
  const selectionRef = useRef(selection)
  useEffect(() => {
    selectionRef.current = selection
  }, [selection])

  function clearSelection(acted?: readonly string[]): void {
    if (acted && isReplacedSelection(selectionRef.current, kind, acted)) return
    const anchor = selection.group === kind ? selection.anchor : null
    onSelectionChange({ group: null, paths: [], anchor: null })
    // The bar unmounts with its Clear button, so focus goes to the row the selection grew from, else this group's header.
    if (anchor === null || !visibleSet.has(anchor) || !focusGitRowInGroup(sessionId, kind, anchor)) triggerRef.current?.focus()
  }

  function handleSelect(path: string, intent: SelectIntent): void {
    if (intent === 'click') onSelectionChange(clickRow(kind, path))
    else if (intent === 'toggle') onSelectionChange(toggle(selection, kind, path))
    else if (intent === 'range') onSelectionChange(range(selection, kind, path, visiblePaths))
    else {
      const result = extend(selection, kind, visiblePaths, path, intent === 'extend-down' ? 1 : -1)
      onSelectionChange(result.selection)
      if (result.target) focusGitRowInGroup(sessionId, kind, result.target)
    }
  }

  const renderRow = (entry: GitChangesFileEntry, showFolder: boolean) => (
    <li key={entry.path}>
      <GitChangesFileRow
        entry={entry}
        group={kind}
        sessionId={sessionId}
        selected={isSelected(selection, kind, entry.path)}
        showFolder={showFolder}
        onSelect={(intent) => handleSelect(entry.path, intent)}
        onOpenDiff={(activation) => onOpenDiff(entry, kind, activation)}
        onDiscard={onDiscard}
      />
    </li>
  )

  return (
    <div className="flex flex-col">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <GroupHeaderRow>
          <GroupHeaderTrigger label={label} count={entries.length} triggerRef={triggerRef} />
          {(kind === 'changes' || kind === 'untracked') && (
            <IconButton
              ref={discardAllRef}
              size="icon-xs"
              label={`Discard all in ${label}`}
              className={cn('shrink-0', HEADER_ACTION_BUTTON_CLASS)}
              onClick={() =>
                onDiscard({ group: kind, paths: entries.map((entry) => entry.path) }, () => {
                  if (discardAllRef.current?.isConnected) discardAllRef.current.focus()
                  else focusNearestGroupTrigger(sessionId, kind)
                })
              }
            >
              <Trash2Icon aria-hidden />
            </IconButton>
          )}
          {bulk && (
            <Tooltip>
              {/* Low item (#1111): `aria-describedby={undefined}` stops Radix pointing the trigger at this tooltip's own content -- `aria-label` below already is the full accessible name, so without this a screen reader reads it twice. */}
              <TooltipTrigger asChild aria-describedby={undefined}>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={bulkAccessibleName ?? undefined}
                  aria-busy={bulkPending}
                  aria-disabled={bulkPending || undefined}
                  // Low item (#1111): `aria-disabled:opacity-50` -- every other busy control in
                  // this panel dims while pending (`GitChangesFileRow.tsx`'s kebab trigger, the
                  // Commit button); this one didn't.
                  className={cn('shrink-0', HEADER_ACTION_BUTTON_CLASS, 'aria-disabled:pointer-events-none aria-disabled:opacity-50', bulkPending && 'opacity-100')}
                  onClick={() => void runBulkAction()}
                >
                  {bulkPending ? <Spinner className="size-4" /> : <bulk.icon aria-hidden className="size-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{bulkAccessibleName}</TooltipContent>
            </Tooltip>
          )}
        </GroupHeaderRow>
        <CollapsibleContent>
          {selectedHere.length > 0 && (
            <GitSelectionBar
              sessionId={sessionId}
              group={kind}
              paths={selectedHere}
              onClear={clearSelection}
              onDiscard={onDiscard}
            />
          )}
          <ul data-git-group-list={kind} aria-label={`${label} files`} className="flex flex-col gap-0 py-1">
            {buckets.map((bucket) =>
              bucket.folder === '' ? (
                bucket.entries.map((entry) => renderRow(entry, true))
              ) : (
                <li key={`folder:${bucket.folder}`}>
                  <GitChangesFolderHeader
                    sessionId={sessionId}
                    group={kind}
                    folder={bucket.folder}
                    entries={bucket.entries}
                    open={folderOpen[folderKey(kind, bucket.folder)] ?? true}
                    onOpenChange={(next) => useGitChangesStore.getState().setFolderOpen(sessionId, folderKey(kind, bucket.folder), next)}
                    onDiscard={onDiscard}
                  >
                    <ul className="flex flex-col gap-0">
                      {bucket.entries.map((entry) => renderRow(entry, false))}
                    </ul>
                  </GitChangesFolderHeader>
                </li>
              )
            )}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
