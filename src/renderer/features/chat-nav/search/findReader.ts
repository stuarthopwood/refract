import { collectRowText, getPane, mountedRows, renderedRanges } from './findDom'
import type { FindRow } from './findIndex'
import type { MessageMatchGroup, SearchMessage } from './findMatcher'

/** A mounted user or agent row contributes its DOM text; every other row contributes the text it shows once opened,
 * because a collapsed row's DOM does not hold the words hidden inside it. */
export function messageReader(sessionId: string, rows: readonly FindRow[]) {
  const pane = getPane(sessionId)
  const mounted = pane ? mountedRows(pane) : new Map<string, HTMLElement>()
  return (i: number): SearchMessage | null => {
    const row = rows[i]
    if (!row) return null
    if (row.kind === 'user' || row.kind === 'agent') {
      const element = mounted.get(row.rowId)
      const text = element ? collectRowText(element).text : ''
      if (text !== '') return { id: row.rowId, text, origin: 'rendered' }
    }
    return row.text ? { id: row.rowId, text: row.text, origin: 'source' } : null
  }
}

/** True when a mounted user or agent row's rendered match count disagrees with a group counted from source text. */
export function needsRecount(
  sessionId: string,
  groups: readonly MessageMatchGroup[],
  byId: ReadonlyMap<string, FindRow>,
  query: string,
  matchCase: boolean,
  capped: boolean
): boolean {
  const pane = getPane(sessionId)
  if (!pane) return false
  const rows = mountedRows(pane)
  return groups.some((group, position) => {
    const kind = byId.get(group.id)?.kind
    const row = rows.get(group.id)
    if (group.origin !== 'source' || row === undefined || (kind !== 'user' && kind !== 'agent')) return false
    // The last group of a capped search was truncated, so it may legitimately render more.
    const truncated = capped && position === groups.length - 1
    const rendered = renderedRanges(row, query, matchCase, group.spans.length + 1).length
    return truncated ? rendered < group.spans.length : rendered !== group.spans.length
  })
}
