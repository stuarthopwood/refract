// The repo has no jsdom, so the progress renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChecklistProgress } from './ChecklistProgress'

const render = (complete: number, total: number): string => renderToStaticMarkup(createElement(ChecklistProgress, { complete, total }))
const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

describe('ChecklistProgress', () => {
  it('holds_one_progressbar_counting_the_whole_checklist_with_its_text_as_the_value_text', () => {
    // Mutation: count only the open items, or leave the default "{percent}%" value text.
    const html = render(26, 29)
    expect(html.match(/role="progressbar"/g)).toHaveLength(1)
    expect(html).toContain('aria-valuenow="26"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="29"')
    expect(html).toContain('aria-valuetext="26 of 29 complete"')
    expect(textOf(html)).toContain('26 of 29 complete')
  })

  it('draws_the_thin_bar', () => {
    expect(render(1, 4)).toMatch(/role="progressbar"[^>]*class="[^"]*\bh-\[3px\]/)
  })

  it('says_complete_never_items_whatever_the_count', () => {
    for (const [complete, total] of [[0, 1], [1, 1], [1, 2]] as const) {
      const text = textOf(render(complete, total))
      expect(text).toContain(`${complete} of ${total} complete`)
      expect(text).not.toContain('item')
    }
  })

  it('an_empty_checklist_has_no_progressbar', () => {
    // Mutation: draw a 0 of 0 bar, whose percent is meaningless.
    expect(render(0, 0)).not.toContain('role="progressbar"')
  })

  it('a_finished_checklist_reads_full', () => {
    const html = render(3, 3)
    expect(html).toContain('aria-valuenow="3"')
    expect(html).toContain('aria-valuetext="3 of 3 complete"')
    expect(html).toContain('width:100%')
  })
})
