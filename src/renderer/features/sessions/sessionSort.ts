import type { SessionSort, SessionStatus } from '../../../shared/model'

export const SESSION_SORT_LABELS: Readonly<Record<SessionSort, string>> = {
  recent: 'Recent activity',
  name: 'Name (A-Z)',
  status: 'Status (needs you first)'
}

// Needs-you first, since it is the only status that waits on the developer.
const STATUS_RANK: Readonly<Record<SessionStatus, number>> = { 'needs-you': 0, working: 1, idle: 2, stopped: 3 }

interface Sortable {
  name: string
  status: SessionStatus
  createdAt: string
  lastActivityAt: string
}

// Date.parse, not string comparison: a fractional second ("...:00.5Z") sorts before "...:00Z" as text.
function newestFirst(a: string, b: string): number {
  return (Date.parse(b) || 0) - (Date.parse(a) || 0)
}

const COMPARATORS: Readonly<Record<SessionSort, (a: Sortable, b: Sortable) => number>> = {
  recent: (a, b) => newestFirst(a.lastActivityAt, b.lastActivityAt),
  name: (a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || newestFirst(a.createdAt, b.createdAt),
  status: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || newestFirst(a.lastActivityAt, b.lastActivityAt)
}

/**
 * Orders a Project group's Sessions. Remaining ties keep input order (Array.sort is stable), and
 * `buildSessionTree` keeps input order for siblings, so one flat sort orders every nesting level.
 */
export function sortSessions<T extends Sortable>(sessions: readonly T[], sort: SessionSort): T[] {
  return [...sessions].sort(COMPARATORS[sort])
}
