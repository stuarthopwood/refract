import type { GitChangesGroupKind, GitStatusMap, GitStatusMark } from '../../../../shared/model'

/** What the Explorer offers for one path (#1842, FR-325). `group` is the panel group the action runs against. */
export interface ExplorerGitActions {
  stage: boolean
  unstage: boolean
  discard: boolean
  discardGroup: GitChangesGroupKind | null
}

const NONE: ExplorerGitActions = { stage: false, unstage: false, discard: false, discardGroup: null }

/** Marks whose file the panel lists in a group, and which group a discard targets. Conflicted and ignored rows are absent on purpose. */
const GROUP_OF_MARK: Partial<Record<GitStatusMark, GitChangesGroupKind>> = {
  modified: 'changes',
  deleted: 'changes',
  renamed: 'changes',
  untracked: 'untracked',
  added: 'staged',
  staged: 'staged'
}

/** Which of Stage, Unstage and Discard apply to a file with this mark; none for conflicted, ignored or unchanged. */
export function explorerGitActions(mark: GitStatusMark | undefined): ExplorerGitActions {
  const group = mark === undefined ? undefined : GROUP_OF_MARK[mark]
  if (!group) return NONE
  return { stage: group !== 'staged', unstage: group === 'staged', discard: true, discardGroup: group }
}

/** Exactly the changed files below `folder`: no folder rows, no conflicted or ignored files, nothing outside it. */
export function changedFilesUnder(folder: string, statusMap: GitStatusMap): { path: string; group: GitChangesGroupKind }[] {
  const prefix = folder === '' ? '' : `${folder}/`
  const found: { path: string; group: GitChangesGroupKind }[] = []
  for (const [path, mark] of Object.entries(statusMap)) {
    const group = GROUP_OF_MARK[mark]
    if (group && path.startsWith(prefix)) found.push({ path, group })
  }
  return found
}
