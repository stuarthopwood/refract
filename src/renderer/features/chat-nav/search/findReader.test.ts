import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FindRow } from './findIndex'
import type { MessageMatchGroup } from './findMatcher'

const dom = vi.hoisted(() => ({
  pane: {} as object | null,
  mounted: new Map<string, object>(),
  rowText: new Map<object, string>(),
  rendered: new Map<object, number>()
}))

vi.mock('./findDom', () => ({
  getPane: () => dom.pane,
  mountedRows: () => dom.mounted,
  collectRowText: (row: object) => ({ text: dom.rowText.get(row) ?? '', nodes: [], starts: [] }),
  renderedRanges: (row: object) => Array.from({ length: dom.rendered.get(row) ?? 0 })
}))

import { messageReader, needsRecount } from './findReader'

const rows: FindRow[] = [
  { rowId: 'u1', kind: 'user', text: 'source of the user row', turnIndex: 0 },
  { rowId: 't1', kind: 'tool', text: 'grep\nhidden needle in output', turnIndex: 0 }
]

beforeEach(() => {
  dom.pane = {}
  dom.mounted = new Map()
  dom.rowText = new Map()
  dom.rendered = new Map()
})

describe('messageReader', () => {
  it('reads_a_mounted_collapsed_tool_rows_source_text_even_though_its_dom_lacks_the_word', () => {
    const element = {}
    dom.mounted.set('t1', element)
    dom.rowText.set(element, 'grep')
    expect(messageReader('s', rows)(1)).toEqual({ id: 't1', text: rows[1]!.text, origin: 'source' })
  })

  it('reads_a_mounted_user_rows_rendered_text', () => {
    const element = {}
    dom.mounted.set('u1', element)
    dom.rowText.set(element, 'rendered words')
    expect(messageReader('s', rows)(0)).toEqual({ id: 'u1', text: 'rendered words', origin: 'rendered' })
  })

  it('falls_back_to_source_for_an_unmounted_user_row', () => {
    expect(messageReader('s', rows)(0)).toEqual({ id: 'u1', text: rows[0]!.text, origin: 'source' })
  })

  it('returns_nothing_past_the_end_of_the_index', () => {
    expect(messageReader('s', rows)(5)).toBeNull()
  })
})

describe('needsRecount', () => {
  const group = (id: string, count: number): MessageMatchGroup => ({
    id,
    origin: 'source',
    spans: Array.from({ length: count }, (_, i) => ({ start: i, end: i + 1 })),
    snippets: []
  })
  const byId = new Map<string, FindRow>([
    ['u1', rows[0]!],
    ['t1', rows[1]!],
    ['n1', { rowId: 'n1', kind: 'notice', text: 'x', turnIndex: 0 }],
    ['a1', { rowId: 'a1', kind: 'ask', text: 'x', turnIndex: 0 }],
    ['c1', { rowId: 'c1', kind: 'subagents', text: 'x', turnIndex: 0 }]
  ])

  it('ignores_tool_notice_ask_and_subagents_rows_even_when_their_rendered_counts_differ', () => {
    const groups = ['t1', 'n1', 'a1', 'c1'].map((id) => {
      const element = {}
      dom.mounted.set(id, element)
      dom.rendered.set(element, 5)
      return group(id, 1)
    })
    expect(needsRecount('s', groups, byId, 'x', false, false)).toBe(false)
  })

  it('asks_for_a_recount_when_a_mounted_user_rows_rendered_count_differs_from_its_source_count', () => {
    const element = {}
    dom.mounted.set('u1', element)
    dom.rendered.set(element, 2)
    expect(needsRecount('s', [group('u1', 1)], byId, 'x', false, false)).toBe(true)
    dom.rendered.set(element, 1)
    expect(needsRecount('s', [group('u1', 1)], byId, 'x', false, false)).toBe(false)
  })

  it('lets_the_truncated_last_group_of_a_capped_search_render_more_but_not_fewer', () => {
    const element = {}
    dom.mounted.set('u1', element)
    dom.rendered.set(element, 3)
    expect(needsRecount('s', [group('u1', 2)], byId, 'x', false, true)).toBe(false)
    dom.rendered.set(element, 1)
    expect(needsRecount('s', [group('u1', 2)], byId, 'x', false, true)).toBe(true)
  })

  it('does_nothing_without_a_pane', () => {
    dom.pane = null
    expect(needsRecount('s', [group('u1', 1)], byId, 'x', false, false)).toBe(false)
  })
})
