import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { isHiddenByView, visibleItems } from './checklist-view'

const items = [makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c' })]

describe('visibleItems', () => {
  it('todo_drops_complete_items_and_keeps_order', () => {
    expect(visibleItems(items, 'todo').map((item) => item.id)).toEqual(['b', 'c'])
  })

  it('all_and_graph_keep_every_item', () => {
    expect(visibleItems(items, 'all')).toHaveLength(3)
    expect(visibleItems(items, 'graph')).toHaveLength(3)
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
})
