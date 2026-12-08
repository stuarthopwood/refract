import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { TookLine } from './TookLine'

// TookLine renders a single <span> whose only child is the label string, so read that child directly.
const text = (item: ChecklistItem): string => {
  const element = TookLine({ item })
  return element === null ? '' : String(element.props.children)
}
const done = (overrides: Partial<ChecklistItem>): ChecklistItem =>
  makeItem({ id: 'a', status: 'complete', startedAt: '2026-12-04T10:00:00Z', completedAt: '2026-12-04T10:20:00Z', ...overrides })

describe('TookLine', () => {
  it('an_untimed_step_that_ran_says_how_long_it_took', () => {
    expect(text(done({}))).toBe('Took 20 min')
  })

  it('a_duration_step_says_how_it_compares_with_its_box', () => {
    expect(text(done({ timeBox: { kind: 'duration', minutes: 30 } }))).toBe('Took 20 min of 30 min')
    expect(text(done({ timeBox: { kind: 'duration', minutes: 15 } }))).toBe('Took 20 min, 5 min over')
  })

  it('a_step_finished_after_its_due_time_says_how_far_over', () => {
    expect(text(done({ timeBox: { kind: 'due', at: '2026-12-04T10:10:00Z' } }))).toBe('Took 20 min, 10 min over')
  })

  it('a_multi_day_step_reads_in_days_and_hours_never_raw_minutes', () => {
    // 3381 minutes from 10:00 on the 4th.
    const days = { completedAt: '2026-12-06T18:21:00Z' }
    expect(text(done(days))).toBe('Took 2d 8h')
    expect(text(done({ ...days, timeBox: { kind: 'duration', minutes: 30 } }))).toBe('Took 2d 8h, 2d 7h over')
  })

  it('a_step_that_was_never_in_progress_shows_no_line', () => {
    expect(text(makeItem({ id: 'a', status: 'complete', completedAt: '2026-12-04T10:20:00Z' }))).toBe('')
  })

  it('an_unfinished_step_shows_no_line', () => {
    expect(text(makeItem({ id: 'a', status: 'in_progress', startedAt: '2026-12-04T10:00:00Z' }))).toBe('')
  })
})
