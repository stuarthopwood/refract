import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { listGroups, type ListSection, type ListSegment } from './checklist-order'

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

/** The sections of every group of a view, flattened: the plain (untimed) list reads as one section. */
const sectionsOf = (items: readonly ChecklistItem[], view: 'todo' | 'mine' | 'all', showCompleted = true, now = 0, pinnedId: string | null = null): ListSection[] =>
  listGroups(items, view, showCompleted, now, pinnedId).flatMap((group) => group.sections)

/** The segments of every section of a view, flattened. */
const segmentsOf = (items: readonly ChecklistItem[], view: 'todo' | 'mine' | 'all', showCompleted = true): ListSegment[] => sectionsOf(items, view, showCompleted).flatMap((section) => section.segments)

describe('listGroups plain list', () => {
  it('all_lists_every_step_in_dependency_order_with_one_group_per_layer', () => {
    expect(shape(segmentsOf(demo, 'all'))).toEqual([['i1', 'i3', 'i4', 'i7'], ['i2', 'i5', 'i6']])
  })

  it('todo_hides_complete_steps_without_moving_a_layer', () => {
    expect(shape(segmentsOf(demo, 'todo'))).toEqual([['i3', 'i4', 'i7'], ['i2', 'i5', 'i6']])
  })

  it('all_hides_complete_steps_unless_show_completed_is_on', () => {
    expect(shape(segmentsOf(demo, 'all', false))).toEqual([['i3', 'i4', 'i7'], ['i2', 'i5', 'i6']])
  })

  it('mine_lists_your_steps_in_dependency_order_with_layers_read_over_the_whole_checklist', () => {
    const items = [
      makeItem({ id: 'i1', owner: 'agent' }),
      makeItem({ id: 'i2', owner: 'human', dependsOn: ['i1'] }),
      makeItem({ id: 'i3', owner: 'either' }),
      makeItem({ id: 'i4', owner: 'human', dependsOn: ['i1'] })
    ]
    // i1 is the agent's, so it is not listed; i2 and i4 stay one layer, which i3 does not share.
    expect(shape(segmentsOf(items, 'mine'))).toEqual(['i3', ['i2', 'i4']])
  })

  it('a_layer_left_with_one_shown_step_is_a_plain_row', () => {
    const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b' }), makeItem({ id: 'c', dependsOn: ['a'] })]
    expect(shape(segmentsOf(items, 'todo'))).toEqual(['b', 'c'])
    expect(shape(segmentsOf(items, 'all'))).toEqual([['a', 'b'], 'c'])
  })

  it('a_checklist_without_dependencies_keeps_creation_order_and_has_no_group', () => {
    const flat = [makeItem({ id: 'i3' }), makeItem({ id: 'i1' }), makeItem({ id: 'i2' })]
    expect(shape(segmentsOf(flat, 'all'))).toEqual(['i3', 'i1', 'i2'])
  })

  it('the_group_holds_the_items_themselves_in_list_order', () => {
    const first = segmentsOf(demo, 'all')[0]
    expect(first?.kind === 'group' ? first.items.map((item) => item.id) : null).toEqual(['i1', 'i3', 'i4', 'i7'])
  })

  it('does_not_reorder_or_change_the_stored_items', () => {
    const ids = demo.map((item) => item.id)
    segmentsOf(demo, 'all')
    expect(demo.map((item) => item.id)).toEqual(ids)
  })
})

const local = (hour: number, minute: number, dayOffset = 0): number => new Date(2026, 11, 4 + dayOffset, hour, minute).getTime()
const due = (id: string, at: number, extra: Partial<ChecklistItem> = {}): ChecklistItem =>
  makeItem({ id, timeBox: { kind: 'due', at: new Date(at).toISOString() }, ...extra })
const NOW = local(12, 0)
const sectioned = (items: readonly ChecklistItem[], view: 'todo' | 'all' = 'all', now = NOW): Array<[string | null, Array<string | string[]>]> =>
  sectionsOf(items, view, true, now).map((section) => [section.heading, shape(section.segments)])

describe('listGroups', () => {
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
    expect(sectionsOf(items, 'mine', true, NOW).map((section) => [section.heading, shape(section.segments)])).toEqual([
      ['Today', ['mine_today']],
      ['No date', ['mine_plain']]
    ])
  })

  it('mine_without_show_completed_drops_complete_steps_and_their_time_section', () => {
    const items = [makeItem({ id: 'done', owner: 'human', status: 'complete' }), due('late', local(11, 0), { owner: 'human' })]
    expect(sectionsOf(items, 'mine', false, NOW).map((section) => shape(section.segments))).toEqual([['late']])
    expect(sectionsOf(items, 'mine', true, NOW).map((section) => shape(section.segments))).toEqual([['late'], ['done']])
  })
})

describe('listGroups groups', () => {
  const grouped = (items: readonly ChecklistItem[], view: 'todo' | 'mine' | 'all' = 'all', showCompleted = true): Array<[string | null, string | null, Array<string | string[]>]> =>
    listGroups(items, view, showCompleted, NOW).flatMap((group) => group.sections.map((section): [string | null, string | null, Array<string | string[]>] => [group.heading, section.heading, shape(section.segments)]))

  it('lists_one_group_per_label_in_order_of_first_appearance_with_other_steps_last', () => {
    const items = [makeItem({ id: 'loose' }), makeItem({ id: 'ship1', group: 'Ship' }), makeItem({ id: 'plan1', group: 'Plan' }), makeItem({ id: 'ship2', group: 'Ship' })]
    expect(grouped(items)).toEqual([
      ['Ship', null, ['ship1', 'ship2']],
      ['Plan', null, ['plan1']],
      ['Other steps', null, ['loose']]
    ])
  })

  it('a_checklist_with_no_label_has_no_group_heading', () => {
    expect(grouped([makeItem({ id: 'a' }), makeItem({ id: 'b' })])).toEqual([[null, null, ['a', 'b']]])
  })

  it('time_headings_nest_inside_each_group', () => {
    const items = [
      makeItem({ id: 'p_plain', group: 'Plan' }),
      due('p_late', local(11, 0), { group: 'Plan' }),
      due('s_today', local(18, 0), { group: 'Ship' }),
      makeItem({ id: 's_plain', group: 'Ship' })
    ]
    expect(grouped(items)).toEqual([
      ['Plan', 'Overdue', ['p_late']],
      ['Plan', 'No date', ['p_plain']],
      ['Ship', 'Today', ['s_today']],
      ['Ship', 'No date', ['s_plain']]
    ])
  })

  it('a_parallel_group_never_crosses_a_group_heading', () => {
    const items = [
      makeItem({ id: 'r', group: 'Plan' }),
      makeItem({ id: 'a', group: 'Plan', dependsOn: ['r'] }),
      makeItem({ id: 'b', group: 'Ship', dependsOn: ['r'] }),
      makeItem({ id: 'c', group: 'Plan', dependsOn: ['r'] })
    ]
    // a, b and c share a layer, but b sits under another heading, so only a and c bracket.
    expect(grouped(items)).toEqual([
      ['Plan', null, ['r', ['a', 'c']]],
      ['Ship', null, ['b']]
    ])
  })

  it('a_dependency_across_groups_keeps_each_step_under_its_own_group', () => {
    const items = [makeItem({ id: 'ship', group: 'Ship', dependsOn: ['plan'] }), makeItem({ id: 'plan', group: 'Plan' })]
    expect(grouped(items)).toEqual([
      ['Ship', null, ['ship']],
      ['Plan', null, ['plan']]
    ])
  })

  it('a_group_whose_steps_are_all_hidden_by_the_view_has_no_heading', () => {
    const items = [makeItem({ id: 'done', group: 'Plan', status: 'complete' }), makeItem({ id: 'open', group: 'Ship' })]
    expect(grouped(items, 'todo')).toEqual([['Ship', null, ['open']]])
    expect(grouped(items, 'all', false)).toEqual([['Ship', null, ['open']]])
    expect(grouped(items, 'all', true)).toEqual([
      ['Plan', null, ['done']],
      ['Ship', null, ['open']]
    ])
  })

  it('a_pinned_complete_step_is_listed_though_the_view_hides_it', () => {
    const items = [makeItem({ id: 'done', status: 'complete' }), makeItem({ id: 'open' })]
    expect(sectionsOf(items, 'all', false, NOW, 'done').flatMap((section) => shape(section.segments))).toEqual(['done', 'open'])
    expect(sectionsOf(items, 'all', false, NOW).flatMap((section) => shape(section.segments))).toEqual(['open'])
  })

  it('sections_of_one_group_share_one_heading', () => {
    const items = [due('p1', local(11, 0), { group: 'Plan' }), makeItem({ id: 'p2', group: 'Plan' }), makeItem({ id: 's1', group: 'Ship' })]
    expect(listGroups(items, 'all', true, NOW).map((group) => [group.heading, group.sections.map((section) => section.heading)])).toEqual([
      ['Plan', ['Overdue', 'No date']],
      ['Ship', ['No date']]
    ])
  })

  it('a_real_label_named_other_steps_stays_apart_from_the_unlabelled_group', () => {
    const items = [makeItem({ id: 'real', group: 'Other steps' }), makeItem({ id: 'loose' })]
    expect(listGroups(items, 'all', true, NOW).map((group) => [group.heading, group.sections.flatMap((section) => shape(section.segments))])).toEqual([
      ['Other steps', ['real']],
      ['Other steps', ['loose']]
    ])
  })
})
