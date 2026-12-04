import { notifyPersistentError, useRepositoriesStore } from '@/state'
import { isProjectTrusted } from '@/lib/project-trust'
import type { Repository } from '../../../shared/model'
import { FlagIcon, PaletteIcon, PencilIcon, ShieldCheckIcon, ShieldOffIcon, Trash2Icon } from 'lucide-react'
import type { SessionRowAction } from './sessionActions'

interface RepositoryActionHandlers {
  onRename(): void
  onColour(): void
  onReport(): void
  onRemove(): void
  onToggleTrust(): void
}

/** Flips the Project's trust from its row menu; a failed save is reported, never silent. */
export async function toggleProjectTrust(repository: Pick<Repository, 'id' | 'name' | 'trusted'>): Promise<void> {
  const failure = await useRepositoriesStore.getState().setTrusted(repository.id, !isProjectTrusted(repository))
  if (failure) notifyPersistentError(`Couldn't change trust for ${repository.name}: ${failure}`)
}

/** The repo header's menu entries, shared by its right-click and "..." menus so they cannot drift. */
export function buildRepositoryActions(handlers: RepositoryActionHandlers, hasGithubRemote: boolean, trusted: boolean): SessionRowAction[] {
  return [
    { kind: 'item', key: 'rename', icon: PencilIcon, label: 'Rename', onSelect: handlers.onRename },
    { kind: 'item', key: 'colour', icon: PaletteIcon, label: 'Project colour…', onSelect: handlers.onColour },
    trusted
      ? { kind: 'item', key: 'trust', icon: ShieldOffIcon, label: 'Untrust this Project', onSelect: handlers.onToggleTrust }
      : { kind: 'item', key: 'trust', icon: ShieldCheckIcon, label: 'Trust this Project', onSelect: handlers.onToggleTrust },
    ...(hasGithubRemote
      ? ([{ kind: 'item', key: 'report', icon: FlagIcon, label: 'GitHub report…', onSelect: handlers.onReport }] as const)
      : []),
    { kind: 'separator' },
    { kind: 'item', key: 'remove', icon: Trash2Icon, label: 'Remove project…', variant: 'destructive', onSelect: handlers.onRemove }
  ]
}
