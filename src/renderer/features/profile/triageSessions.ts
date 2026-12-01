// Which Sessions the low-memory Triage dialog may stop (FR-037, #1890).

import type { SessionSummary } from '../../../shared/ipc'

type TriageSession = Pick<SessionSummary, 'status' | 'archivedAt' | 'pause'>

function isIdleUnarchived(session: TriageSession): boolean {
  return session.status === 'idle' && !session.archivedAt
}

/** A paused Session that finished its turn is idle too, but Stop would undo a pause the user set on purpose. */
export function isIdleStoppable(session: TriageSession): boolean {
  return isIdleUnarchived(session) && !session.pause
}

/** How many Sessions Triage could stop; the low-memory row shows its Triage action only when this is at least 1. */
export function countIdleStoppable(sessions: readonly TriageSession[]): number {
  return sessions.filter(isIdleStoppable).length
}

/** Idle Sessions Triage leaves out because they are paused; the dialog says how many. */
export function countPausedIdle(sessions: readonly TriageSession[]): number {
  return sessions.filter((session) => isIdleUnarchived(session) && session.pause).length
}

/** The dialog's note on idle Sessions it left out; `null` when none were. */
export function pausedSkippedLine(count: number): string | null {
  if (count <= 0) return null
  return `Skipped ${count} paused ${count === 1 ? 'Session' : 'Sessions'}.`
}
