import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { orderByTime, type TimeRun } from './checklist-time-order'

const local = (hour: number, minute: number, dayOffset = 0): number => new Date(2026, 11, 4 + dayOffset, hour, minute).getTime()
const due = (id: string, at: number, extra: Partial<ChecklistItem> = {}): ChecklistItem =>
  makeItem({ id, timeBox: { kind: 'due', at: new Date(at).toISOString() }, ...extra })
const flat = (runs: TimeRun[]): string[] => runs.flatMap((run) => run.items.map((item) => item.id))
const headings = (runs: TimeRun[]): (string | null)[] => runs.map((run) => run.heading)

const NOW = local(12, 0)

describe('orderByTime', () => {
  it('no_timed_unfinished_step_keeps_the_stored_order_and_no_heading', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', status: 'complete', timeBox: { kind: 'due', at: new Date(local(1, 0)).toISOString() } })]
    expect(orderByTime(items, NOW)).toEqual([{ heading: null, items }])
  })

  it('overdue_steps_come_first_earliest_due_first_then_today_later_and_no_date', () => {
    const runs = orderByTime(
      [makeItem({ id: 'plain' }), due('later', local(9, 0, 2)), due('today', local(18, 0)), due('late', local(11, 0)), due('later_still', local(11, 30))],
      NOW
    )
    expect(headings(runs)).toEqual(['Overdue', 'Today', 'Later', 'No date'])
    expect(flat(runs)).toEqual(['late', 'later_still', 'today', 'later', 'plain'])
  })

  it('a_dependency_is_pulled_up_with_its_overdue_dependent_and_stays_above_it', () => {
    const items = [makeItem({ id: 'plain' }), makeItem({ id: 'dep' }), due('late', local(11, 0), { dependsOn: ['dep'], waitingOn: ['dep'] })]
    const runs = orderByTime(items, NOW)
    expect(headings(runs)).toEqual(['Overdue', 'No date'])
    expect(flat(runs)).toEqual(['dep', 'late', 'plain'])
  })

  it('a_chain_takes_the_earliest_group_of_anything_downstream', () => {
    const items = [
      makeItem({ id: 'a' }),
      makeItem({ id: 'b', dependsOn: ['a'], waitingOn: ['a'] }),
      due('c', local(10, 0), { dependsOn: ['b'], waitingOn: ['a', 'b'] }),
      due('d', local(10, 30))
    ]
    expect(flat(orderByTime(items, NOW))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('equal_due_instants_keep_the_stored_order', () => {
    const items = [due('first', local(15, 0)), due('second', local(15, 0))]
    expect(flat(orderByTime(items, NOW))).toEqual(['first', 'second'])
  })

  it('a_step_due_after_midnight_is_later_until_the_day_rolls_over', () => {
    const items = [due('a', local(0, 30, 1)), makeItem({ id: 'b' })]
    expect(headings(orderByTime(items, local(23, 59)))).toEqual(['Later', 'No date'])
    expect(headings(orderByTime(items, local(0, 10, 1)))).toEqual(['Today', 'No date'])
  })

  it('complete_steps_stay_last_in_stored_order_with_no_heading', () => {
    const items = [makeItem({ id: 'done1', status: 'complete' }), due('a', local(11, 0)), makeItem({ id: 'done2', status: 'complete' })]
    const runs = orderByTime(items, NOW)
    expect(headings(runs)).toEqual(['Overdue', null])
    expect(flat(runs)).toEqual(['a', 'done1', 'done2'])
  })

  it('a_duration_not_yet_started_has_no_date', () => {
    const items = [makeItem({ id: 'run', timeBox: { kind: 'duration', minutes: 30 } }), due('a', local(18, 0))]
    expect(headings(orderByTime(items, NOW))).toEqual(['Today', 'No date'])
  })
})
