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

/** Builds the ordered action list for a session row; a Session being deleted in the background has none. */
export function buildSessionRowActions(session: SessionSummary, handlers: SessionRowActionHandlers, deleting = false): SessionRowAction[] {
  if (deleting) return []
  const isArchived = !!session.archivedAt
  const protectedSession = isProjectSession(session) ? {} : { disabled: true, reason: personalAgentProtectedReason(session.name) }
  const visibilityAction: SessionRowAction = session.hiddenAt
    ? { kind: 'item', key: 'unhide', icon: EyeIcon, label: 'Unhide', onSelect: handlers.onUnhide }
    : { kind: 'item', key: 'hide', icon: EyeOffIcon, label: 'Hide', onSelect: handlers.onHide }
  return [
    {
      kind: 'item',
      key: 'new-conversation',
      icon: PlusIcon,
      label: 'New conversation',
      ...(handlers.newConversation.blockedReason === null
        ? {}
        : { disabled: true, reason: handlers.newConversation.blockedReason }),
      onSelect: handlers.newConversation.onSelect
    },
    { kind: 'separator' },
    { kind: 'item', key: 'rename', icon: PencilIcon, label: 'Rename', onSelect: handlers.onRename },
    { kind: 'item', key: 'open-in-split', icon: Columns2Icon, label: 'Open in split', onSelect: handlers.onOpenInSplit },
    ...(isProjectSession(session)
      ? ([
          { kind: 'item', key: 'copy-path', icon: CopyIcon, label: 'Copy worktree path', onSelect: handlers.onCopyPath },
          { kind: 'item', key: 'reveal', icon: RevealActionIcon, label: REVEAL_ACTION_LABEL, onSelect: handlers.onReveal }
        ] as const)
      : []),
    ...(isProjectSession(session) ? [visibilityAction] : []),
    isArchived
      ? { kind: 'item', key: 'restore', icon: ArchiveRestoreIcon, label: 'Restore', onSelect: handlers.onRestore }
      : { kind: 'item', key: 'archive', icon: ArchiveIcon, label: 'Archive', ...protectedSession, onSelect: handlers.onArchive },
    ...(canTogglePause(session)
      ? ([
          { kind: 'separator' },
          {
            kind: 'item',
            key: 'pause',
            icon: session.pause ? PlayIcon : PauseIcon,
            label: session.pause === 'pausing' ? 'Cancel pause' : session.pause ? 'Resume' : 'Pause',
            onSelect: handlers.onTogglePause
          }
        ] as const)
      : []),
    ...(session.status === 'idle' && handlers.prewalk
      ? ([
          {
            kind: 'item',
            key: 'prewalk',
            icon: FootprintsIcon,
            label: handlers.prewalk.state === 'armed' ? 'Cancel prewalk (armed)' : 'Arm prewalk',
            onSelect: handlers.prewalk.onToggle
          }
        ] as const)
      : []),
    ...(session.status !== 'stopped'
      ? ([{ kind: 'item', key: 'stop', icon: SquareIcon, label: 'Stop agent', onSelect: handlers.onStopAgent }] as const)
      : isArchived
        ? []
        : ([{ kind: 'item', key: 'start', icon: PlayIcon, label: 'Start agent', onSelect: handlers.onStartAgent }] as const)),
    { kind: 'separator' },
    {
      kind: 'item',
      key: 'delete',
      icon: Trash2Icon,
      label: 'Delete…',
      variant: 'destructive',
      ...protectedSession,
      onSelect: handlers.onDelete
    }
  ]
}
