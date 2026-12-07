// The repo has no jsdom: a result row is rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FIND_KIND_LABEL, type FindKind } from './findKind'
import { FIND_KIND_ICON, FindResultRow } from './FindResultsList'
import type { FlatMatch } from './useChatFind'

const KINDS = Object.keys(FIND_KIND_LABEL) as FindKind[]

const matchOf = (kind: FindKind): FlatMatch =>
  ({ id: 'row-1', ordinal: 0, kind, turnIndex: 2, snippet: { before: 'a ', match: 'needle', after: ' b' } }) as FlatMatch

const render = (kind: FindKind, current = false) =>
  renderToStaticMarkup(createElement(FindResultRow, { match: matchOf(kind), current, onSelect: () => undefined }))

describe('FindResultRow', () => {
  it('names_the_six_kinds_You_Agent_Tool_Notice_Ask_Subagents', () => {
    expect(KINDS.map((kind) => FIND_KIND_LABEL[kind])).toEqual(['You', 'Agent', 'Tool', 'Notice', 'Ask', 'Subagents'])
  })

  it.each(KINDS)('shows_the_%s_label_as_text_inside_the_button_so_it_is_in_the_accessible_name', (kind) => {
    const html = render(kind)
    const button = /<button[^>]*>([\s\S]*)<\/button>/.exec(html)?.[1] ?? ''
    expect(button).toMatch(new RegExp(`(^|>)${FIND_KIND_LABEL[kind]}(<|$)`))
    expect(html).toContain('Turn 3')
  })

  it('gives_every_kind_its_own_icon_hidden_from_assistive_tech', () => {
    expect(new Set(KINDS.map((kind) => FIND_KIND_ICON[kind])).size).toBe(KINDS.length)
    for (const kind of KINDS) expect(render(kind)).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('marks_the_current_result', () => {
    expect(render('tool', true)).toContain('aria-current="true"')
    expect(render('tool', false)).not.toContain('aria-current')
  })
})
