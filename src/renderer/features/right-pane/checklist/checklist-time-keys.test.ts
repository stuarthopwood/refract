import { describe, expect, it } from 'vitest'
import { timeStatesKey } from './checklist-time-announcements'
import { timeGroupKey } from './checklist-time-order'
import { makeItem } from './checklist-fixtures'
import { overdueCount } from './time-box'

const T0 = Date.parse('2026-12-04T10:00:00Z')
const MIN = 60_000
const running = (id: string, minutes: number) =>
  makeItem({ id, status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes }, alarm: { on: true, warnMinutes: 5 } })

describe('the keys the panel, announcer and badge read the clock through', () => {
  const items = [running('a', 60), running('b', 90), makeItem({ id: 'plain' })]

  it('time_group_key_is_the_same_across_ticks_that_move_no_step_so_the_list_is_not_re_sorted', () => {
    expect(timeGroupKey(items, T0 + 1000)).toBe(timeGroupKey(items, T0 + 16_000))
    expect(timeGroupKey(items, T0 + 16_000)).toBe(timeGroupKey(items, T0 + 20 * MIN))
  })

  it('time_group_key_changes_when_a_step_goes_overdue', () => {
    expect(timeGroupKey(items, T0 + 59 * MIN)).not.toBe(timeGroupKey(items, T0 + 61 * MIN))
  })

  it('time_states_key_changes_only_when_a_step_enters_another_state', () => {
    expect(timeStatesKey(items, T0 + MIN)).toBe(timeStatesKey(items, T0 + 20 * MIN))
    expect(timeStatesKey(items, T0 + 54 * MIN)).not.toBe(timeStatesKey(items, T0 + 56 * MIN))
  })

  it('overdue_count_is_the_badge_figure', () => {
    expect(overdueCount(items, T0 + 59 * MIN)).toBe(0)
    expect(overdueCount(items, T0 + 61 * MIN)).toBe(1)
    expect(overdueCount(items, T0 + 91 * MIN)).toBe(2)
  })
})
