// The repo has no jsdom, so the chip renders to a string and the assertions read that markup.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { TimeChipView } from './TimeChip'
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

  it('untimed_and_complete_steps_have_no_chip', () => {
    expect(render(makeItem({ id: 'b' }), start)).toBe('')
    expect(render({ ...running, status: 'complete' }, start)).toBe('')
  })
})
