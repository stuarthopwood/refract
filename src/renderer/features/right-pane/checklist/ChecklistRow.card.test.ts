// The repo has no jsdom, so rows render to a string and the assertions read the row's own opening tag.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '@/features/settings/markupText'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'

const render = (extra: { isNext?: boolean; flat?: boolean } = {}): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(
        'ol',
        null,
        createElement(ChecklistRow, {
          sessionId: 's1',
          checklistId: 'p1',
          agentRunning: true,
          isNext: extra.isNext ?? false,
          flat: extra.flat,
          agentName: 'Refract',
          item: makeItem({ id: 'a' }),
          pending: false,
          onTick: () => {},
          refusal: undefined
        })
      )
    )
  )

const rowClasses = (html: string): string[] => {
  const tag = /<li[^>]*data-slot="checklist-row"[^>]*>/.exec(html)?.[0] ?? ''
  expect(tag).not.toBe('')
  return (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
}

describe('ChecklistRow card', () => {
  it('a_row_is_a_borderless_card_on_the_chat_card_surface_with_no_divider_line', () => {
    // Mutation: bring back border-b/border-divider, or drop the card fill.
    const classes = rowClasses(render())
    expect(classes).toEqual(expect.arrayContaining(['bg-chat-card-bg', 'rounded-lg']))
    expect(classes).not.toContain('border-b')
    expect(classes).not.toContain('border-divider')
  })

  it('a_card_keeps_a_visible_boundary_in_forced_colours', () => {
    // Mutation: drop forced-colors:border and the card fill vanishes into the page.
    expect(rowClasses(render()).some((name) => name.startsWith('forced-colors:border'))).toBe(true)
  })

  it('the_next_row_swaps_the_card_fill_for_the_next_fill_and_is_marked_as_the_current_step', () => {
    // Mutation: keep both fills on one row, or drop aria-current on the Next row.
    const html = render({ isNext: true })
    const classes = rowClasses(html)
    expect(classes).toContain('bg-checklist-next-bg')
    expect(classes).not.toContain('bg-chat-card-bg')
    expect(html).toMatch(/<li[^>]*data-slot="checklist-row"[^>]*aria-current="step"/)
    expect(markupText(html)).toContain('Next')
  })

  it('a_row_that_is_not_next_is_not_marked_as_the_current_step', () => {
    expect(render()).not.toContain('aria-current')
  })

  it('a_row_inside_an_enclosing_card_stays_flat_with_its_divider_and_no_card_fill', () => {
    // Mutation: ignore flat, and a card sits inside the Subagents card.
    const classes = rowClasses(render({ flat: true }))
    expect(classes).toEqual(expect.arrayContaining(['border-b', 'border-divider']))
    expect(classes).not.toContain('bg-chat-card-bg')
    expect(classes).not.toContain('rounded-lg')
    expect(classes.some((name) => name.startsWith('forced-colors:border'))).toBe(false)
  })

  it('a_flat_row_that_is_next_keeps_the_next_fill', () => {
    expect(rowClasses(render({ flat: true, isNext: true }))).toContain('bg-checklist-next-bg')
  })
})
