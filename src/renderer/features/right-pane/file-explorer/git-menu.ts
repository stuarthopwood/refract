import { MinusIcon, PlusIcon, Trash2Icon, type LucideIcon } from 'lucide-react'
import type { GitChangesGroupKind, GitStatusMap, GitStatusMark } from '../../../../shared/model'
import type { DiscardRequest } from '../git-changes/useDiscardConfirm'
import { changedFilesUnder, explorerGitActions } from './git-actions'

export type ExplorerGitKey = 'stage' | 'unstage' | 'discard'

export interface ExplorerGitItem {
  key: ExplorerGitKey
  label: string
  icon: LucideIcon
}

const ICONS: Record<ExplorerGitKey, LucideIcon> = { stage: PlusIcon, unstage: MinusIcon, discard: Trash2Icon }

/** The Stage, Unstage and Discard items one Explorer row offers (#1842 FR-325); empty for conflicted, ignored or unchanged rows. */
export function explorerGitItems(
  node: { kind: string; path: string; gitStatus?: GitStatusMark },
  statusMap: GitStatusMap | undefined
): ExplorerGitItem[] {
  const folder = node.kind === 'folder'
  const files = folder
    ? changedFilesUnder(node.path, statusMap ?? {})
    : (() => {
        const actions = explorerGitActions(node.gitStatus)
        return actions.discardGroup ? [{ path: node.path, group: actions.discardGroup }] : []
      })()
  const keys: ExplorerGitKey[] = []
  if (files.some((file) => file.group !== 'staged')) keys.push('stage')
  if (files.some((file) => file.group === 'staged')) keys.push('unstage')
  if (files.length > 0) keys.push('discard')
  const labels: Record<ExplorerGitKey, string> = folder
    ? { stage: 'Stage folder', unstage: 'Unstage folder', discard: 'Discard folder changes' }
    : { stage: 'Stage', unstage: 'Unstage', discard: 'Discard changes' }
  return keys.map((key) => ({ key, label: labels[key], icon: ICONS[key] }))
}

/** Splits an Explorer row's changed files into the paths each action takes. */
export function explorerGitTargets(
  node: { kind: string; path: string; gitStatus?: GitStatusMark },
  statusMap: GitStatusMap | undefined
): { stage: string[]; unstage: string[]; discard: DiscardRequest | null } {
  const files: { path: string; group: GitChangesGroupKind }[] =
    node.kind === 'folder'
      ? changedFilesUnder(node.path, statusMap ?? {})
      : (() => {
          const group = explorerGitActions(node.gitStatus).discardGroup
          return group ? [{ path: node.path, group }] : []
        })()
  const byGroup = (group: GitChangesGroupKind): string[] => files.filter((file) => file.group === group).map((file) => file.path)
  const parts = (['changes', 'staged', 'untracked'] as const).map((group) => ({ group, paths: byGroup(group) })).filter((part) => part.paths.length > 0)
  const [first, ...rest] = parts
  return {
    stage: [...byGroup('changes'), ...byGroup('untracked')],
    unstage: byGroup('staged'),
    discard: first ? { group: first.group, paths: first.paths, rest } : null
  }
}
