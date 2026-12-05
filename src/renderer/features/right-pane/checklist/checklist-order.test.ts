import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { listSegments, type ListSegment } from './checklist-order'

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
