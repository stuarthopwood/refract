import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { listSections, listSegments, type ListSegment } from './checklist-order'

// The demo: i3 and i4 are roots, i7 is a root created last, i5 waits on i3, i4 and i7, i6 on i3 and i4.
const demo = [
  makeItem({ id: 'i1', status: 'complete' }),
  makeItem({ id: 'i2', dependsOn: ['i1'] }),
  makeItem({ id: 'i3' }),
  makeItem({ id: 'i4' }),
  makeItem({ id: 'i5', dependsOn: ['i3', 'i4', 'i7'] }),
  makeItem({ id: 'i6', dependsOn: ['i3', 'i4'] }),
  makeItem({ id: 'i7' })
]

const shape = (segments: readonly ListSegment[]): Array<string | string[]> => segments.map((segment) => (segment.kind === 'row' ? segment.item.id : [...segment.ids]))

describe('listSegments', () => {
  it('all_lists_every_step_in_dependency_order_with_one_group_per_layer', () => {
    expect(shape(listSegments(demo, 'all'))).toEqual([['i1', 'i3', 'i4', 'i7'], ['i2', 'i5', 'i6']])
  })

  it('todo_hides_complete_steps_without_moving_a_layer', () => {
    expect(shape(listSegments(demo, 'todo'))).toEqual([['i3', 'i4', 'i7'], ['i2', 'i5', 'i6']])
  })

  it('mine_lists_your_steps_in_dependency_order_with_layers_read_over_the_whole_checklist', () => {
    const items = [
      makeItem({ id: 'i1', owner: 'agent' }),
      makeItem({ id: 'i2', owner: 'human', dependsOn: ['i1'] }),
      makeItem({ id: 'i3', owner: 'either' }),
      makeItem({ id: 'i4', owner: 'human', dependsOn: ['i1'] })
    ]
    // i1 is the agent's, so it is not listed; i2 and i4 stay one layer, which i3 does not share.
    expect(shape(listSegments(items, 'mine'))).toEqual(['i3', ['i2', 'i4']])
  })

  it('a_layer_left_with_one_shown_step_is_a_plain_row', () => {
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' }), makeItem({ id: 'c', dependsOn: ['a'] })]
    expect(shape(listSegments(items, 'todo'))).toEqual(['b', 'c'])
    expect(shape(listSegments(items, 'all'))).toEqual([['a', 'b'], 'c'])
  })

  it('a_checklist_without_dependencies_keeps_creation_order_and_has_no_group', () => {
    const flat = [makeItem({ id: 'i3' }), makeItem({ id: 'i1' }), makeItem({ id: 'i2' })]
    expect(shape(listSegments(flat, 'all'))).toEqual(['i3', 'i1', 'i2'])
  })

  it('the_group_holds_the_items_themselves_in_list_order', () => {
    const first = listSegments(demo, 'all')[0]
    expect(first?.kind === 'group' ? first.items.map((item) => item.id) : null).toEqual(['i1', 'i3', 'i4', 'i7'])
  })

  it('does_not_reorder_or_change_the_stored_items', () => {
    const ids = demo.map((item) => item.id)
    listSegments(demo, 'all')
    expect(demo.map((item) => item.id)).toEqual(ids)
  })
})

const local = (hour: number, minute: number, dayOffset = 0): number => new Date(2026, 11, 4 + dayOffset, hour, minute).getTime()
const due = (id: string, at: number, extra: Partial<ChecklistItem> = {}): ChecklistItem =>
  makeItem({ id, timeBox: { kind: 'due', at: new Date(at).toISOString() }, ...extra })
const NOW = local(12, 0)
const sectioned = (items: readonly ChecklistItem[], view: 'todo' | 'all' = 'all', now = NOW): Array<[string | null, Array<string | string[]>]> =>
  listSections(items, view, now).map((section) => [section.heading, shape(section.segments)])

describe('listSections', () => {
  it('no_timed_unfinished_step_is_one_plain_section_in_dependency_order', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', status: 'complete', timeBox: { kind: 'due', at: new Date(local(1, 0)).toISOString() } })]
    expect(sectioned(items)).toEqual([[null, ['a', 'b']]])
    expect(sectioned(items, 'todo')).toEqual([[null, ['a']]])
  })

  it('overdue_comes_first_earliest_due_first_then_today_later_and_no_date', () => {
    const items = [makeItem({ id: 'plain' }), due('later', local(9, 0, 2)), due('today', local(18, 0)), due('late', local(11, 0)), due('later_still', local(11, 30))]
    expect(sectioned(items)).toEqual([
      ['Overdue', ['late', 'later_still']],
      ['Today', ['today']],
      ['Later', ['later']],
      ['No date', ['plain']]
    ])
  })

  it('a_dependency_is_pulled_up_with_its_overdue_dependent_and_stays_above_it', () => {
    const items = [makeItem({ id: 'plain' }), makeItem({ id: 'dep' }), due('late', local(11, 0), { dependsOn: ['dep'] })]
    expect(sectioned(items)).toEqual([
      ['Overdue', ['dep', 'late']],
      ['No date', ['plain']]
    ])
  })

  it('a_chain_takes_the_earliest_group_of_anything_downstream', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', dependsOn: ['a'] }), due('c', local(10, 0), { dependsOn: ['b'] }), due('d', local(10, 30))]
    expect(sectioned(items)).toEqual([['Overdue', ['a', 'b', 'c', 'd']]])
  })

  it('equal_due_instants_keep_the_stored_order', () => {
    expect(sectioned([due('first', local(15, 0)), due('second', local(15, 0))])).toEqual([['Today', ['first', 'second']]])
  })

  it('a_step_due_after_midnight_is_later_until_the_day_rolls_over', () => {
    const items = [due('a', local(0, 30, 1)), makeItem({ id: 'b' })]
    expect(sectioned(items, 'all', local(23, 59)).map(([heading]) => heading)).toEqual(['Later', 'No date'])
    expect(sectioned(items, 'all', local(0, 10, 1)).map(([heading]) => heading)).toEqual(['Today', 'No date'])
  })

  it('complete_steps_follow_in_stored_order_under_no_heading_and_todo_drops_them', () => {
    const items = [makeItem({ id: 'done1', status: 'complete' }), due('a', local(11, 0)), makeItem({ id: 'done2', status: 'complete' })]
    expect(sectioned(items)).toEqual([
      ['Overdue', ['a']],
      [null, ['done1', 'done2']]
    ])
    expect(sectioned(items, 'todo')).toEqual([['Overdue', ['a']]])
  })

  it('a_duration_not_yet_started_has_no_date', () => {
    const items = [makeItem({ id: 'run', timeBox: { kind: 'duration', minutes: 30 } }), due('a', local(18, 0))]
    expect(sectioned(items).map(([heading]) => heading)).toEqual(['Today', 'No date'])
  })

  it('a_parallel_group_never_spans_a_time_heading', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b' }), due('x', local(18, 0), { dependsOn: ['a', 'b'] }), makeItem({ id: 'y', dependsOn: ['a', 'b'] })]
    // a and b are pulled into Today by x; x and y share a layer but y has no date, so they are not one group.
    expect(sectioned(items)).toEqual([
      ['Today', [['a', 'b'], 'x']],
      ['No date', ['y']]
    ])
  })

  it('mine_filters_before_the_time_headings_so_an_agent_step_adds_no_heading_and_pulls_nothing', () => {
    const items = [due('agent_late', local(11, 0), { owner: 'agent' }), due('mine_today', local(18, 0), { owner: 'human' }), makeItem({ id: 'mine_plain', owner: 'either' })]
    expect(listSections(items, 'mine', NOW).map((section) => [section.heading, shape(section.segments)])).toEqual([
      ['Today', ['mine_today']],
      ['No date', ['mine_plain']]
    ])
  })
})
