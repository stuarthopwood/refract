import type { SessionSummary } from '../../../shared/ipc'
import type { DeleteResidue } from '../../../shared/ipc-worktree-hygiene'

export type LineTwoKind = 'delete-incomplete' | 'deleting' | 'start-progress' | 'terminated' | 'archived' | 'activity' | 'branch' | 'none'

/** A stopped Session that died on its own, as opposed to one that failed to start or lost its worktree. */
export function isTerminatedUnexpectedly(session: SessionSummary): boolean {
  return (
    session.status === 'stopped' &&
    Boolean(session.terminatedUnexpectedly) &&
    session.stopReason !== 'worktree-missing' &&
    session.stopReason !== 'start-failed'
  )
}

/**
 * The row's line 2 is one slot; the first match wins (#567). Only a Personal Agent row with no branch that is not a
 * tree parent and has no metadata rail (#2787) has nothing to show (#2152), so it takes `none` and drops to one line; a
 * branchless Project row keeps its slot. A delete that left residue (FR-557) outranks `deleting`: the marked row is
 * listed as deleting too, but nothing is running.
 */
export function lineTwoKind(
  session: SessionSummary,
  activityText: string | null,
  deleting: boolean,
  treeParent: boolean,
  residue: readonly DeleteResidue[] | null = null,
  hasRail = false
): LineTwoKind {
  if (residue && residue.length > 0) return 'delete-incomplete'
  if (deleting) return 'deleting'
  if (session.startProgress) return 'start-progress'
  if (isTerminatedUnexpectedly(session)) return 'terminated'
  if (session.archivedAt) return 'archived'
  if (activityText && (session.status === 'working' || session.status === 'needs-you')) return 'activity'
  return session.branch || treeParent || hasRail || session.kind !== 'personal' ? 'branch' : 'none'
}

/** A collapsed parent's roll-up takes over only the activity and branch lines; an error, progress or delete line outranks it. */
export const rollUpReplacesLineTwo = (kind: LineTwoKind): boolean => kind === 'activity' || kind === 'branch'

/** A "from <parent>" line is a second line too, so it keeps the two-line height. */
export const rowKeepsTwoLines = (kind: LineTwoKind, hasFromLine: boolean): boolean => kind !== 'none' || hasFromLine
