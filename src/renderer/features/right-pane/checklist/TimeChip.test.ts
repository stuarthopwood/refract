// The repo has no jsdom, so the chip renders to a string and the assertions read that markup.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { TimeChipView } from './TimeChip'
import { markupText } from '../../settings/markupText'
import { makeItem } from './checklist-fixtures'

const start = Date.parse('2026-12-04T10:00:00Z')
const render = (item: ChecklistItem, now: number): string => renderToStaticMarkup(createElement(TimeChipView, { item, now }))
const running = makeItem({
  id: 'a',
  status: 'in_progress',
  startedAt: '2026-12-04T10:00:00Z',
  timeBox: { kind: 'duration', minutes: 15 },
  alarm: { on: false, warnMinutes: 5 }
})

describe('TimeChipView', () => {
  it('running_chip_is_muted_text', () => {
    const html = render(running, start + 60_000)
    expect(html).toContain('14 min left')
    expect(html).toContain('text-muted-foreground')
  })

  it('warning_is_amber_with_words', () => {
    const html = render(running, start + 11 * 60_000)
    expect(html).toContain('text-severity-warning')
    expect(html).toContain('4 min left')
  })

  it('overdue_is_red_with_words', () => {
    const html = render(running, start + 18 * 60_000)
    expect(html).toContain('text-severity-error')
    expect(html).toContain('Overdue 3 min')
  })

  it('icon_is_hidden_so_the_name_is_the_text', () => {
    expect(render(running, start)).toContain('aria-hidden="true"')
  })

  it('an_hours_long_chip_keeps_its_words_and_puts_the_exact_minutes_in_the_tooltip', () => {
    // Mutation: drop the title, or show the exact minutes as the visible text.
    const overdue = render(running, start + (15 + 3381) * 60_000)
    expect(overdue).toContain('Overdue 2d 8h')
    expect(overdue).toContain('title="3381 minutes overdue"')
    const left = render({ ...running, timeBox: { kind: 'duration', minutes: 120 } }, start + 25 * 60_000)
    expect(left).toContain('1h 35m left')
    expect(left).toContain('title="95 minutes left"')
  })

  it('the_tooltip_says_minute_in_the_singular_for_one', () => {
    expect(render(running, start + 14 * 60_000)).toContain('title="1 minute left"')
    expect(render(running, start + 16 * 60_000)).toContain('title="1 minute overdue"')
  })

  it('the_exact_minutes_are_sr_only_text_after_the_words_and_the_name_is_not_doubled', () => {
    const html = render(running, start + (15 + 3381) * 60_000)
    expect(html).toContain('<span class="sr-only">, 3381 minutes overdue</span>')
    expect(html).not.toMatch(/aria-description|aria-label|aria-labelledby/)
    // The visible words stay as they were; the minutes only follow them.
    expect(markupText(html)).toBe('Overdue 2d 8h, 3381 minutes overdue')
    expect(html).toContain('<span>Overdue 2d 8h</span>')
  })

  it('a_chip_that_already_says_the_exact_minutes_adds_no_sr_only_repeat', () => {
    const html = render(running, start + 11 * 60_000)
    expect(html).not.toContain('sr-only')
    expect(html).toContain('title="4 minutes left"')
  })

  it('untimed_and_complete_steps_have_no_chip', () => {
    expect(render(makeItem({ id: 'b' }), start)).toBe('')
    expect(render({ ...running, status: 'complete' }, start)).toBe('')
  })
})
