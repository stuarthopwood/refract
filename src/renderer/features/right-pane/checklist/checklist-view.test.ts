import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { isHiddenByView, visibleItems } from './checklist-view'

const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c' })]

// One step per owner and a complete step of each kind of owner, so a filter on status or on owner alone gives a different answer.
const owned = [
  makeItem({ id: 'ag', owner: 'agent' }),
  makeItem({ id: 'hu', owner: 'human' }),
  makeItem({ id: 'ei', owner: 'either' }),
  makeItem({ id: 'agDone', owner: 'agent', status: 'complete' }),
  makeItem({ id: 'huDone', owner: 'human', status: 'complete' })
]

const ids = (list: readonly { id: string }[]): string[] => list.map((item) => item.id)

describe('visibleItems', () => {
  it('todo_drops_complete_items_and_keeps_order_whatever_the_toggle_says', () => {
    expect(ids(visibleItems(items, 'todo', false))).toEqual(['b', 'c'])
    expect(ids(visibleItems(items, 'todo', true))).toEqual(['b', 'c'])
  })

  it('all_drops_complete_items_until_show_completed_is_on', () => {
    expect(ids(visibleItems(items, 'all', false))).toEqual(['b', 'c'])
    expect(ids(visibleItems(items, 'all', true))).toEqual(['a', 'b', 'c'])
  })

  it('graph_keeps_every_item_whatever_the_toggle_says', () => {
    expect(visibleItems(items, 'graph', false)).toHaveLength(3)
    expect(visibleItems(items, 'graph', true)).toHaveLength(3)
  })

  it('mine_keeps_human_and_either_steps_in_creation_order_and_drops_complete_ones_until_shown', () => {
    expect(ids(visibleItems(owned, 'mine', false))).toEqual(['hu', 'ei'])
    expect(ids(visibleItems(owned, 'mine', true))).toEqual(['hu', 'ei', 'huDone'])
  })

  it('mine_is_empty_when_every_step_is_the_agents', () => {
    expect(visibleItems(owned.filter((item) => item.owner === 'agent'), 'mine', true)).toEqual([])
  })
})

describe('isHiddenByView', () => {
  it('only_complete_items_are_hidden_under_todo_even_with_show_completed_on', () => {
    expect(items.map((item) => isHiddenByView(item, 'todo', false))).toEqual([true, false, false])
    expect(items.map((item) => isHiddenByView(item, 'todo', true))).toEqual([true, false, false])
  })

  it('all_hides_only_complete_items_and_only_while_show_completed_is_off', () => {
    expect(items.map((item) => isHiddenByView(item, 'all', false))).toEqual([true, false, false])
    expect(items.some((item) => isHiddenByView(item, 'all', true))).toBe(false)
  })

  it('every_row_is_hidden_under_graph', () => {
    expect(items.every((item) => isHiddenByView(item, 'graph', true))).toBe(true)
  })

  it('mine_hides_agent_steps_and_complete_steps_so_a_reveal_of_one_needs_all_or_the_toggle', () => {
    expect(owned.map((item) => isHiddenByView(item, 'mine', false))).toEqual([true, false, false, true, true])
    expect(owned.map((item) => isHiddenByView(item, 'mine', true))).toEqual([true, false, false, true, false])
  })
})
