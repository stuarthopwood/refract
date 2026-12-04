import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { timeAnnouncements, timeStates } from './checklist-time-announcements'

const START = Date.parse('2026-12-04T10:00:00Z')
const running = (id: string, minutes: number) =>
  makeItem({ id, text: `Step ${id}`, status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes }, alarm: { on: true, warnMinutes: 5 } })
const minute = (n: number): number => START + n * 60_000

describe('timeAnnouncements', () => {
  it('speaks_once_when_a_step_enters_warning_and_again_only_on_overdue', () => {
    const items = [running('a', 15)]
    const first = timeAnnouncements(timeStates(items, minute(5)), items, minute(10))
    expect(first.lines).toEqual(['Step a: 5 min left'])
    expect(timeAnnouncements(first.states, items, minute(11)).lines).toEqual([])
    const overdue = timeAnnouncements(first.states, items, minute(16))
    expect(overdue.lines).toEqual(['Step a: Overdue 1 min'])
    expect(timeAnnouncements(overdue.states, items, minute(20)).lines).toEqual([])
  })

  it('a_step_first_seen_already_overdue_is_not_news', () => {
    const items = [running('a', 15)]
    expect(timeAnnouncements(new Map(), items, minute(30)).lines).toEqual([])
  })

  it('running_and_done_transitions_are_silent', () => {
    const items = [running('a', 15)]
    const done = [{ ...items[0]!, status: 'complete' as const, completedAt: '2026-12-04T10:10:00Z' }]
    expect(timeAnnouncements(timeStates(items, minute(1)), done, minute(11)).lines).toEqual([])
  })
})
