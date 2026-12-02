import type { SessionSummary } from '../../../shared/ipc'

export type LineTwoKind = 'deleting' | 'start-progress' | 'terminated' | 'archived' | 'activity' | 'branch' | 'none'

/**
 * The row's line 2 is one slot; the first match wins (#567). Only a Personal Agent row with no branch that is not a
 * tree parent has nothing to show (#2152), so it takes `none` and drops to one line; a branchless Project row keeps its slot.
 */
export function lineTwoKind(
  session: SessionSummary,
  activityText: string | null,
  deleting: boolean,
  treeParent: boolean
): LineTwoKind {
  if (deleting) return 'deleting'
  if (session.startProgress) return 'start-progress'
  const terminated =
    session.status === 'stopped' &&
    session.terminatedUnexpectedly &&
    session.stopReason !== 'worktree-missing' &&
    session.stopReason !== 'start-failed'
  if (terminated) return 'terminated'
  if (session.archivedAt) return 'archived'
  if (activityText && (session.status === 'working' || session.status === 'needs-you')) return 'activity'
  return session.branch || treeParent || session.kind !== 'personal' ? 'branch' : 'none'
}

/** A "from <parent>" line is a second line too, so it keeps the two-line height. */
export const rowKeepsTwoLines = (kind: LineTwoKind, hasFromLine: boolean): boolean => kind !== 'none' || hasFromLine
