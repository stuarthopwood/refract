import { isProjectTrusted } from '@/lib/project-trust'
import { saveProjectTrust } from '@/lib/save-project-trust'
import type { Repository } from '../../../shared/model'
import { ArrowDownToLineIcon, FlagIcon, PaletteIcon, PencilIcon, ShieldCheckIcon, ShieldOffIcon, Trash2Icon } from 'lucide-react'
import type { PullOriginMenuState } from './pullOrigin'
import type { SessionRowAction } from './sessionActions'

interface RepositoryActionHandlers {
  onRename(): void
  onColour(): void
  onReport(): void
  onRemove(): void
  onToggleTrust(): void
  onPullOrigin(): void
}

/** Flips the Project's trust from its row menu; a failed save is reported, never silent. */
export async function toggleProjectTrust(repository: Pick<Repository, 'id' | 'name' | 'trusted'>): Promise<void> {
  await saveProjectTrust(repository.id, !isProjectTrusted(repository), `Couldn't change trust for ${repository.name}`)
}

/** The repo header's menu entries, shared by its right-click and "..." menus so they cannot drift. */
export function buildRepositoryActions(
  handlers: RepositoryActionHandlers,
  hasGithubRemote: boolean,
  trusted: boolean,
  pull: PullOriginMenuState
): SessionRowAction[] {
  return [
    { kind: 'item', key: 'rename', icon: PencilIcon, label: 'Rename', onSelect: handlers.onRename },
    { kind: 'item', key: 'colour', icon: PaletteIcon, label: 'Project colour…', onSelect: handlers.onColour },
    trusted
      ? { kind: 'item', key: 'trust', icon: ShieldOffIcon, label: 'Untrust this Project', onSelect: handlers.onToggleTrust }
      : { kind: 'item', key: 'trust', icon: ShieldCheckIcon, label: 'Trust this Project', onSelect: handlers.onToggleTrust },
    ...(pull === 'hidden' && !hasGithubRemote ? [] : ([{ kind: 'separator' }] as const)),
    ...(pull === 'hidden'
      ? []
      : ([
          {
            kind: 'item',
            key: 'pull-origin',
            icon: ArrowDownToLineIcon,
            label: 'Pull from origin',
            ...(pull === 'running' ? { disabled: true, busy: true, reason: 'Pulling from origin…' } : {}),
            onSelect: handlers.onPullOrigin
          }
        ] as const)),
    ...(hasGithubRemote
      ? ([{ kind: 'item', key: 'report', icon: FlagIcon, label: 'GitHub report…', onSelect: handlers.onReport }] as const)
      : []),
    { kind: 'separator' },
    { kind: 'item', key: 'remove', icon: Trash2Icon, label: 'Remove project…', variant: 'destructive', onSelect: handlers.onRemove }
  ]
}
