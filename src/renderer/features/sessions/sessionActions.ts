import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  Columns2Icon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  FootprintsIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
  type LucideIcon
} from 'lucide-react'
import type { SessionSummary } from '../../../shared/ipc'
import { isProjectSession } from '../../../shared/model'
import { REVEAL_ACTION_LABEL, RevealActionIcon } from '@/components/revealAction'
import { canTogglePause } from '../chat/pauseActions'
import { personalAgentProtectedReason } from '../personal-agent/personal-agent-wording'

/** A session row menu entry: a separator or an item. */
export type SessionRowAction =
  | { kind: 'separator' }
  | {
      kind: 'item'
      key: string
      label: string
      icon: LucideIcon
      variant?: 'destructive'
      disabled?: boolean
      /** Shows the shared spinner in place of the icon while the item's work is running. */
      busy?: boolean
      /** Why the item is disabled; shown as a tooltip and exposed as its accessible description. */
      reason?: string
      onSelect: () => void
    }

/** Callbacks behind each session row menu item. */
export interface SessionRowActionHandlers {
  onRename(): void
  onOpenInSplit(): void
  onCopyPath(): void
  onReveal(): void
  onArchive(): void
  onRestore(): void
  onHide(): void
  onUnhide(): void
  onStopAgent(): void
  onStartAgent(): void
  onTogglePause(): void
  onDelete(): void
  /** Starts a new Conversation in this Session; `blockedReason` is why it can't right now (null when it can). */
  newConversation: { blockedReason: string | null; onSelect(): void }
  /** Present only where the menu can drive OMP; `state` is OMP's last report. */
  prewalk?: { state: 'armed' | 'off' | 'unknown'; onToggle(): void }
}

type SessionRowItem = Extract<SessionRowAction, { kind: 'item' }>

/** Joins item groups with one separator between each pair of non-empty groups, so no separator leads, trails or doubles. */
function joinGroups(groups: SessionRowItem[][]): SessionRowAction[] {
  return groups.filter((group) => group.length > 0).flatMap((group, index): SessionRowAction[] => (index === 0 ? group : [{ kind: 'separator' }, ...group]))
}

/** Builds the ordered action list for a session row (Lifecycle, Workspace, Visibility, Destructive); a Session being deleted in the background has none. */
export function buildSessionRowActions(session: SessionSummary, handlers: SessionRowActionHandlers, deleting = false): SessionRowAction[] {
  if (deleting) return []
  const isArchived = !!session.archivedAt
  const isProject = isProjectSession(session)
  const protectedSession = isProject ? {} : { disabled: true, reason: personalAgentProtectedReason(session.name) }
  const lifecycle: SessionRowItem[] = [
    {
      kind: 'item',
      key: 'new-conversation',
      icon: PlusIcon,
      label: 'New conversation',
      ...(handlers.newConversation.blockedReason === null
        ? {}
        : { disabled: true, reason: handlers.newConversation.blockedReason }),
      onSelect: handlers.newConversation.onSelect
    }
  ]
  if (session.status === 'stopped' && !isArchived) {
    lifecycle.push({ kind: 'item', key: 'start', icon: PlayIcon, label: 'Start agent', onSelect: handlers.onStartAgent })
  }
  if (canTogglePause(session)) {
    lifecycle.push({
      kind: 'item',
      key: 'pause',
      icon: session.pause ? PlayIcon : PauseIcon,
      label: session.pause === 'pausing' ? 'Cancel pause' : session.pause ? 'Resume' : 'Pause',
      onSelect: handlers.onTogglePause
    })
  }
  if (session.status !== 'stopped') {
    lifecycle.push({ kind: 'item', key: 'stop', icon: SquareIcon, label: 'Stop agent', onSelect: handlers.onStopAgent })
  }
  if (session.status === 'idle' && handlers.prewalk) {
    lifecycle.push({
      kind: 'item',
      key: 'prewalk',
      icon: FootprintsIcon,
      label: handlers.prewalk.state === 'armed' ? 'Cancel prewalk (armed)' : 'Arm prewalk',
      onSelect: handlers.prewalk.onToggle
    })
  }
  lifecycle.push(
    isArchived
      ? { kind: 'item', key: 'restore', icon: ArchiveRestoreIcon, label: 'Restore', onSelect: handlers.onRestore }
      : { kind: 'item', key: 'archive', icon: ArchiveIcon, label: 'Archive', ...protectedSession, onSelect: handlers.onArchive }
  )
  const workspace: SessionRowItem[] = [
    { kind: 'item', key: 'rename', icon: PencilIcon, label: 'Rename', onSelect: handlers.onRename },
    { kind: 'item', key: 'open-in-split', icon: Columns2Icon, label: 'Open in split', onSelect: handlers.onOpenInSplit },
    ...(isProject
      ? [
          { kind: 'item', key: 'copy-path', icon: CopyIcon, label: 'Copy worktree path', onSelect: handlers.onCopyPath } as const,
          { kind: 'item', key: 'reveal', icon: RevealActionIcon, label: REVEAL_ACTION_LABEL, onSelect: handlers.onReveal } as const
        ]
      : [])
  ]
  const visibility: SessionRowItem[] = !isProject
    ? []
    : session.hiddenAt
      ? [{ kind: 'item', key: 'unhide', icon: EyeIcon, label: 'Unhide', onSelect: handlers.onUnhide }]
      : [{ kind: 'item', key: 'hide', icon: EyeOffIcon, label: 'Hide', onSelect: handlers.onHide }]
  const destructive: SessionRowItem[] = [
    { kind: 'item', key: 'delete', icon: Trash2Icon, label: 'Delete…', variant: 'destructive', ...protectedSession, onSelect: handlers.onDelete }
  ]
  return joinGroups([lifecycle, workspace, visibility, destructive])
}
