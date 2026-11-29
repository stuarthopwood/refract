import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { CheckIcon, Code2Icon, EllipsisVerticalIcon, EyeIcon, MinusIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useChatAreaAnnouncer } from '@/features/chat/chatAreaAnnouncer'
import { useGitChangesStore } from '@/state'
import { DiffStatCounts } from '@/features/sessions/sessionDisplay'
import { STATUS_MARKS } from '../file-explorer/git-decoration'
import { focusGitRow, focusNearestGroupTrigger } from './focus'
import { enterActivation } from './diff-row-open'
import type { RowActivation } from '../file-explorer/row-open'
import type { GitChangesFileEntry, GitChangesGroupKind } from '../../../../shared/model'
import { IconButton } from '@/components/IconButton'
import type { DiscardRequest } from './useDiscardConfirm'

/** What a pointer or key gesture on a row means for the selection (#1839 FR-321). */
export type SelectIntent = 'click' | 'toggle' | 'range' | 'extend-down' | 'extend-up'

export function GitChangesFileRow({
  entry,
  group,
  sessionId,
  selected,
  showFolder,
  onSelect,
  onOpenDiff,
  onDiscard
}: {
  entry: GitChangesFileEntry
  group: GitChangesGroupKind
  sessionId: string
  selected: boolean
  /** False under a folder header, which already names the folder. */
  showFolder: boolean
  onSelect: (intent: SelectIntent) => void
  onOpenDiff: (activation?: RowActivation) => void
  onDiscard: (request: DiscardRequest, returnFocus: () => void) => void
}) {
  const mark = STATUS_MARKS[entry.mark]
  const isConflict = group === 'conflicts'
  const canStage = group !== 'staged'
  const fileName = entry.path.slice(entry.folder ? entry.folder.length + 1 : 0)

  // Mirrors `FileExplorerPanel.tsx`'s own `TreeNodeRow` transient "VS Code not found" state.
  const [vscodeNotFound, setVscodeNotFound] = useState(false)
  useEffect(() => {
    if (!vscodeNotFound) return
    const timer = setTimeout(() => setVscodeNotFound(false), 5000)
    return () => clearTimeout(timer)
  }, [vscodeNotFound])

  async function runOpenInVSCode(): Promise<void> {
    const result = await window.refract.fileExplorer.openInVSCode(sessionId, entry.path)
    setVscodeNotFound(result.ok ? !result.value.opened : true)
  }

  const [confirmResolveOpen, setConfirmResolveOpen] = useState(false)
  const kebabTriggerRef = useRef<HTMLButtonElement>(null)
  const [actionPending, setActionPending] = useState(false)

  // Only restores focus if it's still sitting on `<body>` (nothing else claimed it) or already on
  // this SAME kebab trigger (a no-op either way).
  function restoreKebabFocusIfStillOwed(): void {
    const active = document.activeElement
    if (active === document.body || active === kebabTriggerRef.current) kebabTriggerRef.current?.focus()
  }

  async function handleStage(): Promise<void> {
    if (actionPending) return
    setActionPending(true)
    useChatAreaAnnouncer.getState().announce(`Staging ${fileName}…`)
    try {
      const result = await useGitChangesStore.getState().stage(sessionId, [entry.path])
      if (result.ok) {
        useChatAreaAnnouncer.getState().announce(`Staged ${fileName}`)
        if (!focusGitRow(sessionId, entry.path)) focusNearestGroupTrigger(sessionId, group)
      } else {
        // A failed stage never moves the row to a new group, so the SAME kebab trigger is still
        // mounted right here.
        restoreKebabFocusIfStillOwed()
      }
    } finally {
      setActionPending(false)
    }
  }

  async function handleUnstage(): Promise<void> {
    if (actionPending) return
    setActionPending(true)
    useChatAreaAnnouncer.getState().announce(`Unstaging ${fileName}…`)
    try {
      const result = await useGitChangesStore.getState().unstage(sessionId, [entry.path])
      if (result.ok) {
        useChatAreaAnnouncer.getState().announce(`Unstaged ${fileName}`)
        if (!focusGitRow(sessionId, entry.path)) focusNearestGroupTrigger(sessionId, group)
      } else {
        restoreKebabFocusIfStillOwed()
      }
    } finally {
      setActionPending(false)
    }
  }

  async function handleConfirmResolve(): Promise<void> {
    setConfirmResolveOpen(false)
    await handleStage()
  }

  // Conflicts has no multi-row action, so it has no selection either.
  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (!isConflict && (event.ctrlKey || event.metaKey)) onSelect('toggle')
    else if (!isConflict && event.shiftKey) onSelect('range')
    else {
      onSelect('click')
      onOpenDiff()
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (!isConflict && event.key === ' ') {
      event.preventDefault()
      onSelect('toggle')
      return
    }
    if (!isConflict && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      onSelect(event.key === 'ArrowDown' ? 'extend-down' : 'extend-up')
      return
    }
    // Chromium sends Ctrl+Enter to a native button as a keypress with "\n", which never clicks, so Enter is handled here.
    const activation = enterActivation(event)
    if (!activation) return
    event.preventDefault()
    onOpenDiff(activation)
  }

  return (
    <div
      className={`group/row flex w-full items-center gap-2 rounded px-1 py-1 text-sm hover:bg-row-hover-bg ${selected ? 'bg-accent text-accent-foreground forced-colors:border forced-colors:border-[Highlight]' : ''}`}
      aria-busy={actionPending}
    >
      <button
        type="button"
        role="option"
        aria-selected={isConflict ? undefined : selected}
        data-git-row-path={entry.path}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        // Space would otherwise click on key-up, opening the diff the toggle just avoided.
        onKeyUp={(event) => {
          if (event.key === ' ') event.preventDefault()
        }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:outline-(length:--focus-ring-width) focus-visible:outline-solid focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {/* The kebab menu closes on select, so the row's status icon is the only place to show pending. */}
        {actionPending ? (
          <Spinner className="size-4 shrink-0 text-muted-foreground" />
        ) : selected ? (
          <CheckIcon aria-hidden className="size-4 shrink-0" />
        ) : (
          <mark.Icon aria-hidden className={`size-4 shrink-0 ${mark.className}`} />
        )}
        <span className="sr-only">{`${mark.label} — Open diff for ${entry.path}`}</span>
        <span aria-hidden className="min-w-0 flex-1 truncate" title={entry.path}>
          {fileName}
          {showFolder && entry.folder && <span className="ml-1 text-xs text-muted-foreground">{entry.folder}</span>}
        </span>
      </button>
      <DiffStatCounts added={entry.additions} removed={entry.deletions} compact accessibleLabel />
      {/* Not "(partial)": that would read as partially staged; this means the count hit the byte cap. */}
      {entry.partial && <span className="shrink-0 text-xs text-muted-foreground">(counts capped)</span>}
      {vscodeNotFound && (
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          VS Code not found
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={kebabTriggerRef}
            size="icon-xs"
            label={`More actions for ${entry.path}`}
            aria-disabled={actionPending || undefined}
            onPointerDown={(event) => {
              if (actionPending) event.preventDefault()
            }}
            onKeyDown={(event) => {
              if (actionPending && (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp')) event.preventDefault()
            }}
            className="text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 group-focus-within/row:opacity-100 aria-expanded:opacity-100 aria-disabled:opacity-50"
          >
            <EllipsisVerticalIcon aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {isConflict ? (
            <DropdownMenuItem icon={CheckIcon} onSelect={() => setConfirmResolveOpen(true)}>
              {`Mark ${fileName} as resolved`}
            </DropdownMenuItem>
          ) : canStage ? (
            <DropdownMenuItem icon={PlusIcon} onSelect={() => void handleStage()}>
              {`Stage ${fileName}`}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem icon={MinusIcon} onSelect={() => void handleUnstage()}>
              {`Unstage ${fileName}`}
            </DropdownMenuItem>
          )}
          {!isConflict && (
            <DropdownMenuItem
              icon={Trash2Icon}
              onSelect={() =>
                onDiscard({ group, paths: [entry.path] }, () => {
                  if (kebabTriggerRef.current?.isConnected) kebabTriggerRef.current.focus()
                  else focusNearestGroupTrigger(sessionId, group)
                })
              }
            >
              {`Discard changes to ${fileName}`}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem icon={EyeIcon} onSelect={() => onOpenDiff()}>
            {`Open diff for ${fileName}`}
          </DropdownMenuItem>
          <DropdownMenuItem icon={Code2Icon} onSelect={() => void runOpenInVSCode()}>
            {`Open ${fileName} in VS Code`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isConflict && (
        <ConfirmAlertDialog
          open={confirmResolveOpen}
          busy={false}
          title={`Mark ${fileName} as resolved?`}
          description={
            <>
              This stages {entry.path} exactly as it is in the worktree right now. If any conflict markers
              (<code>{'<<<<<<<'}</code>, <code>{'======='}</code>, <code>{'>>>>>>>'}</code>) are still in the file, they are staged too.
            </>
          }
          confirmLabel="Mark as resolved"
          onCancel={() => setConfirmResolveOpen(false)}
          onConfirm={() => void handleConfirmResolve()}
          onCloseAutoFocus={() => kebabTriggerRef.current?.focus()}
        />
      )}
    </div>
  )
}
