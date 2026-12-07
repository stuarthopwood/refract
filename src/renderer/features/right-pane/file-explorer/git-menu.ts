import { MinusIcon, PlusIcon, Trash2Icon, type LucideIcon } from 'lucide-react'
import type { GitChangesGroupKind, GitStatusMap, GitStatusMark } from '../../../../shared/model'
import type { DiscardRequest } from '../git-changes/discard-request'
import { changedFilesUnder, explorerGroupOf, type GroupLookup } from './git-actions'

export type ExplorerGitKey = 'stage' | 'unstage' | 'discard'

export interface ExplorerGitItem {
  key: ExplorerGitKey
  label: string
  icon: LucideIcon
}

type ExplorerNode = { kind: string; path: string; gitStatus?: GitStatusMark }
type ExplorerFile = { path: string; group: GitChangesGroupKind }

/** The paths each Explorer action takes for one row; `discard` is null when no file qualifies. */
export interface ExplorerGitTargets {
  stage: string[]
  unstage: string[]
  discard: DiscardRequest | null
}

const ICONS: Record<ExplorerGitKey, LucideIcon> = { stage: PlusIcon, unstage: MinusIcon, discard: Trash2Icon }

function filesOf(node: ExplorerNode, statusMap: GitStatusMap | undefined, lookup: GroupLookup): ExplorerFile[] {
  if (node.kind === 'folder') return changedFilesUnder(node.path, statusMap ?? {}, lookup)
  const group = explorerGroupOf(node.path, node.gitStatus, lookup)
  return group ? [{ path: node.path, group }] : []
}

/** The Stage, Unstage and Discard items one Explorer row offers (#1842 FR-325); empty for conflicted, ignored, unchanged or unplaceable rows. */
export function explorerGitItems(node: ExplorerNode, statusMap: GitStatusMap | undefined, lookup: GroupLookup): ExplorerGitItem[] {
  const files = filesOf(node, statusMap, lookup)
  const keys: ExplorerGitKey[] = []
  if (files.some((file) => file.group !== 'staged')) keys.push('stage')
  if (files.some((file) => file.group === 'staged')) keys.push('unstage')
  if (files.length > 0) keys.push('discard')
  const labels: Record<ExplorerGitKey, string> =
    node.kind === 'folder'
      ? { stage: 'Stage folder', unstage: 'Unstage folder', discard: 'Discard folder changes' }
      : { stage: 'Stage', unstage: 'Unstage', discard: 'Discard changes' }
  return keys.map((key) => ({ key, label: labels[key], icon: ICONS[key] }))
}

/** Splits an Explorer row's changed files into the paths each action takes. */
export function explorerGitTargets(node: ExplorerNode, statusMap: GitStatusMap | undefined, lookup: GroupLookup): ExplorerGitTargets {
  const files = filesOf(node, statusMap, lookup)
  const byGroup = (group: GitChangesGroupKind): string[] => files.filter((file) => file.group === group).map((file) => file.path)
  const parts = (['changes', 'staged', 'untracked'] as const).map((group) => ({ group, paths: byGroup(group) })).filter((part) => part.paths.length > 0)
  const [first, ...rest] = parts
  return {
    stage: [...byGroup('changes'), ...byGroup('untracked')],
    unstage: byGroup('staged'),
    discard: first ? { group: first.group, paths: first.paths, rest } : null
  }
}

export type ExplorerGitCommand =
  | { type: 'discard'; request: DiscardRequest }
  | { type: 'path'; action: 'stage' | 'unstage'; paths: string[] }

/** What choosing a menu item does: open the confirmation for Discard, run the path action for Stage and Unstage; nothing when Discard has no files. */
export function explorerGitCommand(targets: ExplorerGitTargets, key: ExplorerGitKey): ExplorerGitCommand | null {
  if (key === 'discard') return targets.discard ? { type: 'discard', request: targets.discard } : null
  return { type: 'path', action: key, paths: key === 'stage' ? targets.stage : targets.unstage }
}
