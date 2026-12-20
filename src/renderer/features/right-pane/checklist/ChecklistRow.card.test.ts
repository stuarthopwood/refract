// The repo has no jsdom, so rows render to a string and the assertions read the row's own opening tag.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { markupText } from '@/features/settings/markupText'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'

const render = (extra: { isNext?: boolean } = {}): string =>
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

const tagClasses = (tag: string | undefined): string[] => (/class="([^"]*)"/.exec(tag ?? '')?.[1] ?? '').split(/\s+/)

// Line 1's grid, its owner/Next cell and the controls cell, found by their own classes so the lookups survive a reorder of unrelated rows.
const line1 = (html: string) => {
  const gridAt = html.search(/<div(?=[^>]*\bclass="[^"]*\bgrid-cols-\[18px)/)
  expect(gridAt).toBeGreaterThanOrEqual(0)
  const inGrid = html.slice(gridAt)
  const grid = /<div[^>]*>/.exec(inGrid)?.[0]
  const owner = /<span(?=[^>]*\bclass="[^"]*(?=[^"]*\bflex-wrap\b)(?=[^"]*\bitems-center\b))[^>]*>/.exec(inGrid)?.[0]
  const controls = /<div(?=[^>]*\bclass="[^"]*\bcol-start-2\b)[^>]*>/.exec(inGrid.slice(1))?.[0]
  return { grid: tagClasses(grid), owner: tagClasses(owner), controls: tagClasses(controls) }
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
})

describe('ChecklistRow narrow-container layout', () => {
  it('the_row_is_a_size_container_so_line_1_reflows_with_the_pane_width_not_the_window', () => {
    // Mutation: drop @container and every @xs: variant below silently never applies.
    expect(rowClasses(render())).toContain('@container')
  })

  it('line_1_has_two_columns_narrow_and_adds_a_fit_content_owner_column_from_the_xs_container_width', () => {
    // Mutation: keep the unconditional three-column grid, which squeezes the title in a narrow pane.
    const { grid } = line1(render())
    expect(grid).toContain('grid-cols-[18px_minmax(0,1fr)]')
    expect(grid).toContain('@xs:grid-cols-[18px_minmax(0,1fr)_fit-content(45%)]')
    expect(grid).not.toContain('grid-cols-[18px_minmax(0,1fr)_fit-content(45%)]')
  })

  it('the_owner_and_next_marker_sits_under_the_title_narrow_and_in_the_third_column_right_aligned_when_wide', () => {
    // Mutation: leave it on the old end-aligned cell, which has no third column narrow.
    for (const isNext of [false, true]) {
      const { owner } = line1(render({ isNext }))
      expect(owner, `isNext=${isNext}`).toEqual(expect.arrayContaining(['col-start-2', 'justify-start', '@xs:col-start-3', '@xs:justify-end']))
      expect(owner, `isNext=${isNext}`).not.toContain('justify-end')
    }
  })

  it('the_controls_cell_spans_two_columns_only_from_the_xs_width_so_narrow_never_gets_an_implicit_third_column', () => {
    // Mutation: restore an unconditional col-span-2 on the two-column narrow grid.
    const { controls } = line1(render())
    // A variant shorthand span resets the base start, so the variant needs its own start.
    expect(controls).toEqual(
      expect.arrayContaining(['col-start-2', '@xs:col-start-2', '@xs:col-span-2']),
    )
    expect(controls).not.toContain('col-span-2')
  })

  it('the_tab_order_stays_checkbox_then_title_then_owner_and_next_then_controls', () => {
    // Reflow is CSS only; moving the owner cell in the DOM would change Tab and screen-reader order.
    const html = render({ isNext: true })
    const order = ['role="checkbox"', 'data-checklist-number', '@xs:col-start-3', 'data-slot="next-badge"', 'aria-label="Run with agent'].map((needle) => html.indexOf(needle))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
})
