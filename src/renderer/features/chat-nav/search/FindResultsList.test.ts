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

// What a screen reader gets from the button: no icons, no aria-hidden separators.
const accessibleText = (html: string) =>
  (/<button[^>]*>([\s\S]*)<\/button>/.exec(html)?.[1] ?? '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<span aria-hidden="true">[^<]*<\/span>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

describe('FindResultRow', () => {
  it.each(KINDS)('reads_the_%s_kind_label_turn_and_snippet_as_one_accessible_name', (kind) => {
    expect(accessibleText(render(kind))).toBe(`${FIND_KIND_LABEL[kind]} Turn 3 a needle b`)
  })

  it('gives_every_kind_its_own_icon_hidden_from_assistive_tech', () => {
    expect(new Set(KINDS.map((kind) => FIND_KIND_ICON[kind])).size).toBe(KINDS.length)
    for (const kind of KINDS) expect(render(kind)).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('lets_a_row_grow_with_large_text_instead_of_clipping_at_a_fixed_height', () => {
    const html = render('agent')
    expect(html).toContain('min-h-12')
    expect(html).not.toMatch(/(^|[\s"])h-12([\s"]|$)/)
  })

  it('does_not_embolden_the_matched_text', () => {
    expect(render('user')).not.toContain('font-semibold')
  })

  it('marks_the_current_result', () => {
    expect(render('tool', true)).toContain('aria-current="true"')
    expect(render('tool', false)).not.toContain('aria-current')
  })
})
