import { FIND_KIND_LABEL, type FindKind } from './findKind'

export interface FindStatusInput {
  /** False until a search for the current query and case setting has settled. */
  settled: boolean
  total: number
  /** -1 until a match is stepped to. */
  cursor: number
  capped: boolean
  /** The current match's kind, when there is one. */
  kind: FindKind | undefined
}

/** The visible counter text, and the live-region text that also names the current match's kind. */
export function findStatusText({ settled, total, cursor, capped, kind }: FindStatusInput): { status: string; liveStatus: string } {
  if (!settled) return { status: '', liveStatus: '' }
  const more = capped ? '+' : ''
  let status: string
  if (total === 0) status = 'No matches'
  else if (cursor < 0) status = `${total}${more} ${total === 1 && !capped ? 'match' : 'matches'}`
  else status = `${Math.min(cursor, total - 1) + 1} of ${total}${more}`
  return { status, liveStatus: kind ? `${status}, ${FIND_KIND_LABEL[kind]}` : status }
}

/** The index can list more matches in a row than its DOM shows, so the current one clamps to the last rendered; -1 when the row is not current. */
export function currentRenderedOrdinal(isCurrentRow: boolean, ordinal: number, renderedCount: number): number {
  return isCurrentRow ? Math.min(ordinal, renderedCount - 1) : -1
}

/** Announcements for a reveal that could not land exactly on the match. */
export function revealAnnouncements(announce: (text: string) => void): { onGiveUp(): void; onClamp(): void } {
  return {
    onGiveUp: () => announce('Match is in hidden text'),
    onClamp: () => announce('Showing the nearest match')
  }
}
