import type { GitChangesGroupKind, GitChangesSnapshot, GitStatusMap, GitStatusMark } from '../../../../shared/model'

/** Which panel group lists each path, taken from the Git changes snapshot, which is the only source that knows a staged half from a worktree half. */
export type GroupLookup = ReadonlyMap<string, GitChangesGroupKind>

/** `changes` is written last so a path in both halves (partially staged) resolves to its worktree half. */
export function groupLookup(snapshot: GitChangesSnapshot | null | undefined): GroupLookup {
  const lookup = new Map<string, GitChangesGroupKind>()
  if (!snapshot) return lookup
  for (const group of ['conflicts', 'untracked', 'staged', 'changes'] as const) {
    for (const entry of snapshot.groups[group]) lookup.set(entry.path, group)
  }
  return lookup
}

/** Marks that name one group on their own. `renamed` and `deleted` are absent on purpose: either half can carry them. */
const GROUP_OF_MARK: Partial<Record<GitStatusMark, GitChangesGroupKind>> = {
  modified: 'changes',
  untracked: 'untracked',
  added: 'staged',
  staged: 'staged'
}

/** The group a Stage, Unstage or Discard on this path runs against, or `null` when it is conflicted, ignored, unchanged or cannot be told. */
export function explorerGroupOf(path: string, mark: GitStatusMark | undefined, lookup: GroupLookup): GitChangesGroupKind | null {
  if (mark === undefined || mark === 'conflicted' || mark === 'ignored') return null
  const group = lookup.get(path) ?? GROUP_OF_MARK[mark] ?? null
  return group === 'conflicts' ? null : group
}

/** Exactly the changed files below `folder`: no folder rows, no conflicted, ignored or unresolvable files, nothing outside it. */
export function changedFilesUnder(
  folder: string,
  statusMap: GitStatusMap,
  lookup: GroupLookup
): { path: string; group: GitChangesGroupKind }[] {
  const prefix = folder === '' ? '' : `${folder}/`
  const found: { path: string; group: GitChangesGroupKind }[] = []
  for (const [path, mark] of Object.entries(statusMap)) {
    if (!path.startsWith(prefix)) continue
    const group = explorerGroupOf(path, mark, lookup)
    if (group) found.push({ path, group })
  }
  return found
}
