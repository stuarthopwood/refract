// The repo has no jsdom, so the rail renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChecklistRail } from './ChecklistRail'

const span = (text: string) => createElement('span', { key: text }, text)
const render = (metadata: readonly (string | boolean | null)[] | undefined, actions = 'ACTIONS'): string =>
  renderToStaticMarkup(createElement(ChecklistRail, { metadata: metadata?.map((entry) => (typeof entry === 'string' ? span(entry) : entry)), children: span(actions) }))
const separators = (html: string): number => html.match(/data-slot="checklist-rail-separator"/g)?.length ?? 0

describe('ChecklistRail', () => {
  it('joins_the_entries_with_dots_in_order_and_puts_the_actions_after_them', () => {
    // Mutation: reorder, or put a dot before the first entry or after the last.
    const html = render(['time', 'bell', 'deps'])
    expect(separators(html)).toBe(2)
    expect(html.indexOf('>time<')).toBeLessThan(html.indexOf('>bell<'))
    expect(html.indexOf('>bell<')).toBeLessThan(html.indexOf('>deps<'))
    expect(html.indexOf('>deps<')).toBeLessThan(html.indexOf('>ACTIONS<'))
    expect(html).toContain('data-testid="checklist-rail"')
    expect(html).toContain('tabular-nums')
  })

  it('skips_falsy_entries_together_with_their_separators', () => {
    expect(separators(render(['time', false, null, 'value']))).toBe(1)
    expect(separators(render([false, 'only', null]))).toBe(0)
  })

  it('an_empty_rail_shows_only_the_actions', () => {
    for (const metadata of [undefined, [], [false, null]]) {
      const html = render(metadata)
      expect(html).not.toContain('checklist-rail-metadata')
      expect(html).toContain('>ACTIONS<')
    }
  })

  it('the_separator_is_hidden_from_assistive_tech', () => {
    expect(render(['a', 'b'])).toMatch(/<span aria-hidden="true" data-slot="checklist-rail-separator">·<\/span>/)
  })
})
