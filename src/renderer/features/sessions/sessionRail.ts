// The metadata rail that opens a Session row's line 2 (#2787): persona, role, subagents, lanes.
import type { SessionSummary } from '../../../shared/ipc'

export interface SessionRail {
  /** Every segment, joined by " · ": what the row draws. */
  label: string
  /** Only the counts: the row's accessible name already carries the persona, so the description repeats nothing else. */
  counts: string | null
}

export const RAIL_SEPARATOR = ' · '

/** A stopped Session has no running agents whatever its last activity said. */
export function runningSubagentCount(session: SessionSummary): number {
  return session.status === 'stopped' ? 0 : (session.activity?.runningSubagents ?? 0)
}

const countLabel = (count: number, one: string, many: string): string | null => (count > 0 ? `${count} ${count === 1 ? one : many}` : null)

const present = (segment: string | null | undefined): segment is string => Boolean(segment?.trim())

/** The rail for a row, or null when no segment has a value; `lanes` is the row's direct live children in the Session tree. */
export function sessionRail(session: SessionSummary, lanes: number): SessionRail | null {
  const counts = [countLabel(runningSubagentCount(session), 'subagent', 'subagents'), countLabel(lanes, 'lane', 'lanes')].filter(present)
  const label = [session.persona?.displayName, session.persona?.title, ...counts].filter(present).map((segment) => segment.trim())
  return label.length > 0 ? { label: label.join(RAIL_SEPARATOR), counts: counts.length > 0 ? counts.join(RAIL_SEPARATOR) : null } : null
}
