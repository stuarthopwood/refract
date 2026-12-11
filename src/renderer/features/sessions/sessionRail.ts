// The metadata rail that opens a Session row's line 2 (#2787): persona, role, subagents, lanes.
import type { SessionSummary } from '../../../shared/ipc'

export interface SessionRail {
  /** Persona and role: the part that may be cut off when the row is narrow. */
  text: string | null
  /** Subagents and lanes: the part that never clips, and what the row's accessible description repeats. */
  counts: string | null
  /** Only the subagent count: a collapsed parent's roll-up carries the lanes, so its description adds just this. */
  subagents: string | null
}

export const RAIL_SEPARATOR = ' · '

/** A stopped Session has no running agents whatever its last activity said. */
export function runningSubagentCount(session: SessionSummary): number {
  return session.status === 'stopped' ? 0 : (session.activity?.runningSubagents ?? 0)
}

const countLabel = (count: number, one: string, many: string): string | null => (count > 0 ? `${count} ${count === 1 ? one : many}` : null)

const present = (segment: string | null | undefined): segment is string => Boolean(segment?.trim())

const joined = (segments: Array<string | null | undefined>): string | null => {
  const kept = segments.filter(present).map((segment) => segment.trim())
  return kept.length > 0 ? kept.join(RAIL_SEPARATOR) : null
}

/** The rail for a row, or null when no segment has a value; `lanes` is the row's direct live children in the Session tree. */
export function sessionRail(session: SessionSummary, lanes: number): SessionRail | null {
  const subagents = countLabel(runningSubagentCount(session), 'subagent', 'subagents')
  const text = joined([session.persona?.displayName, session.persona?.title])
  const counts = joined([subagents, countLabel(lanes, 'lane', 'lanes')])
  return text !== null || counts !== null ? { text, counts, subagents } : null
}
