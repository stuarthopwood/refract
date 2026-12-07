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

describe('visibleItems', () => {
  it('todo_drops_complete_items_and_keeps_order', () => {
    expect(visibleItems(items, 'todo').map((item) => item.id)).toEqual(['b', 'c'])
  })

  it('all_and_graph_keep_every_item', () => {
    expect(visibleItems(items, 'all')).toHaveLength(3)
    expect(visibleItems(items, 'graph')).toHaveLength(3)
  })

  it('mine_keeps_human_and_either_steps_whatever_their_status_in_creation_order', () => {
    expect(visibleItems(owned, 'mine').map((item) => item.id)).toEqual(['hu', 'ei', 'huDone'])
  })

  it('mine_is_empty_when_every_step_is_the_agents', () => {
    expect(visibleItems(owned.filter((item) => item.owner === 'agent'), 'mine')).toEqual([])
  })
})

describe('isHiddenByView', () => {
  it('only_complete_items_are_hidden_under_todo', () => {
    expect(items.map((item) => isHiddenByView(item, 'todo'))).toEqual([true, false, false])
  })

  it('nothing_is_hidden_under_all_and_every_row_is_hidden_under_graph', () => {
    expect(items.some((item) => isHiddenByView(item, 'all'))).toBe(false)
    expect(items.every((item) => isHiddenByView(item, 'graph'))).toBe(true)
  })

  it('only_agent_steps_are_hidden_under_mine_so_a_reveal_of_one_needs_all', () => {
    expect(owned.map((item) => isHiddenByView(item, 'mine'))).toEqual([true, false, false, true, false])
  })

  it('a_complete_step_of_yours_stays_listed_under_mine', () => {
    expect(isHiddenByView(makeItem({ id: 'x', owner: 'human', status: 'complete' }), 'mine')).toBe(false)
  })
})
