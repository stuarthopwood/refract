// DOM side of chat Find (spec 041, #753): reads rendered row text and turns match spans into Ranges.
import { findSpans, MATCH_CAP, type TextSpan } from './findMatcher'
import { MESSAGE_ROW_SELECTOR } from '../messageRow'

const SKIPPED_TAGS: Record<string, true> = { svg: true, script: true, style: true }
const SKIPPED_SLOTS: Record<string, true> = { 'message-header': true, 'message-footer': true }

/** The two things the text filter reads from an element, so the rule is testable without a DOM. */
export interface TextAncestor {
  tag: string
  attr: (name: string) => string | null
}

/**
 * Whether text under these ancestors (nearest first) is searchable. Trigger buttons are skipped unless the text sits
 * under `data-find-text`; the index lists exactly that text, so source and DOM ordinals agree.
 */
export function countsAsText(ancestors: Iterable<TextAncestor>): boolean {
  let inButton = false
  let optedIn = false
  for (const el of ancestors) {
    if (SKIPPED_TAGS[el.tag] || el.attr('aria-hidden') === 'true' || el.attr('data-search-skip') !== null) return false
    const slot = el.attr('data-slot')
    if (slot !== null && SKIPPED_SLOTS[slot]) return false
    if (el.attr('role') === 'group' && el.attr('aria-label') === 'Attached files') return false
    if (el.attr('class')?.split(/\s+/).includes('sr-only')) return false
    if (el.tag === 'button') inButton = true
    if (el.attr('data-find-text') !== null) optedIn = true
  }
  return optedIn || !inButton
}

function* ancestorsOf(element: Element | null): Generator<TextAncestor> {
  for (let el = element; el; el = el.parentElement) {
    const current = el
    yield { tag: current.localName, attr: (name) => current.getAttribute(name) }
  }
}

export function getPane(sessionId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-session-pane="${CSS.escape(sessionId)}"]`)
}

/** Every mounted message row in the pane, by message id. */
export function mountedRows(pane: HTMLElement): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>()
  for (const row of pane.querySelectorAll<HTMLElement>(MESSAGE_ROW_SELECTOR)) {
    const id = row.dataset.messageId
    if (id) rows.set(id, row)
  }
  return rows
}

export interface RowText {
  text: string
  nodes: Text[]
  starts: number[]
}

/** The searchable text of a rendered row, with the text nodes it came from for Range building. */
export function collectRowText(row: HTMLElement): RowText {
  const root = row.querySelector<HTMLElement>('[data-slot="message-content"]') ?? row
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (countsAsText(ancestorsOf(node.parentElement)) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  })
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data
    if (data === '') continue
    nodes.push(node as Text)
    starts.push(text.length)
    text += data
  }
  return { text, nodes, starts }
}

function locate(rowText: RowText, offset: number, preferEnd: boolean): { node: Text; offset: number } | null {
  const { nodes, starts } = rowText
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    const start = starts[i]
    if (!node || start === undefined) continue
    const length = node.data.length
    const local = offset - start
    if (local < 0) continue
    if (local < length || (preferEnd && local === length)) return { node, offset: local }
  }
  return null
}

export function rangeForSpan(rowText: RowText, span: TextSpan): Range | null {
  const from = locate(rowText, span.start, false)
  const to = locate(rowText, span.end, true)
  if (!from || !to) return null
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  return range
}

/** One Range per match of `query` in the row's rendered text, in order, at most `limit` of them. */
export function renderedRanges(row: HTMLElement, query: string, matchCase: boolean, limit = MATCH_CAP): Range[] {
  const rowText = collectRowText(row)
  const ranges: Range[] = []
  for (const span of findSpans(rowText.text, query, matchCase, undefined, limit)) {
    const range = rangeForSpan(rowText, span)
    if (range) ranges.push(range)
  }
  return ranges
}
