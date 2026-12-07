import { describe, expect, it } from 'vitest'
import { checklistParallelGroups, dependencyChain, dependencyLayers, dependencyOrder, layoutLayers, parallelGroupName, parallelGroups, type OrderNode } from './dependency-order'

const node = (id: string, dependsOn: string[] = []): OrderNode => ({ id, dependsOn })
const ids = (items: readonly OrderNode[]): string[] => items.map((item) => item.id)

// i1 -> i2; i3 and i4 are roots; i7 is a root created last; i5 waits on i3, i4 and i7; i6 on i3 and i4.
const demo = [node('i1'), node('i2', ['i1']), node('i3'), node('i4'), node('i5', ['i3', 'i4', 'i7']), node('i6', ['i3', 'i4']), node('i7')]

describe('layoutLayers', () => {
  it('puts_each_item_on_the_longest_path_from_a_root', () => {
    const diamond = [node('i1'), node('i2', ['i1']), node('i3', ['i1']), node('i4', ['i2', 'i3'])]
    expect(layoutLayers(diamond)).toEqual([['i1'], ['i2', 'i3'], ['i4']])
  })

  it('uses_the_longest_path_when_a_shortcut_exists', () => {
    expect(layoutLayers([node('a'), node('b', ['a']), node('c', ['a', 'b'])])).toEqual([['a'], ['b'], ['c']])
  })

  it('does_not_loop_on_a_bad_snapshot', () => {
    expect(layoutLayers([node('a', ['b']), node('b', ['a'])]).flat().sort()).toEqual(['a', 'b'])
  })

  it('ignores_a_dependency_that_is_not_in_the_list', () => {
    expect(layoutLayers([node('a', ['gone'])])).toEqual([['a']])
  })
})

describe('dependencyLayers', () => {
  it('reads_the_layer_of_every_id', () => {
    expect(Object.fromEntries(dependencyLayers(demo))).toEqual({ i1: 0, i2: 1, i3: 0, i4: 0, i5: 1, i6: 1, i7: 0 })
  })
})

describe('dependencyOrder', () => {
  it('lists_layer_zero_before_layer_one_and_keeps_creation_order_inside_a_layer', () => {
    expect(ids(dependencyOrder(demo))).toEqual(['i1', 'i3', 'i4', 'i7', 'i2', 'i5', 'i6'])
  })

  it('puts_a_dependency_created_later_above_the_step_that_waits_on_it', () => {
    const order = ids(dependencyOrder(demo))
    expect(order.indexOf('i7')).toBeLessThan(order.indexOf('i5'))
  })

  it('keeps_creation_order_when_nothing_has_a_dependency', () => {
    expect(ids(dependencyOrder([node('i3'), node('i1'), node('i2')]))).toEqual(['i3', 'i1', 'i2'])
  })

  it('ignores_an_unknown_dependency_id', () => {
    expect(ids(dependencyOrder([node('i2', ['gone']), node('i1')]))).toEqual(['i2', 'i1'])
  })

  it('returns_every_item_once_when_there_is_a_loop_and_parks_the_loop_last', () => {
    const items = [node('a', ['b']), node('b', ['a']), node('c'), node('d', ['a'])]
    const order = ids(dependencyOrder(items))
    expect([order[0], order[3]]).toEqual(['c', 'd'])
    expect(order.slice(1, 3).sort()).toEqual(['a', 'b'])
  })

  it('returns_a_self_dependency_once_after_the_others', () => {
    expect(ids(dependencyOrder([node('a', ['a']), node('b')]))).toEqual(['b', 'a'])
  })

  it('handles_an_empty_list_and_duplicate_ids', () => {
    expect(dependencyOrder([])).toEqual([])
    expect(ids(dependencyOrder([node('a'), node('a'), node('b', ['a'])]))).toEqual(['a', 'a', 'b'])
  })

  it('does_not_mutate_its_input', () => {
    const input = [node('b', ['a']), node('a')]
    const copy = structuredClone(input)
    const before = [...input]
    dependencyOrder(input, () => 0)
    expect(input).toEqual(copy)
    expect(input).toEqual(before)
    expect(input[0]).toBe(before[0])
  })

  it('sorts_by_rank_before_layer', () => {
    const rankOf: Record<string, number> = { a: 1, b: 0 }
    expect(ids(dependencyOrder([node('a'), node('b')], (item) => rankOf[item.id] ?? 0))).toEqual(['b', 'a'])
  })

  it('lifts_a_dependency_to_the_rank_of_the_earliest_step_that_waits_on_it', () => {
    const rankOf: Record<string, number> = { base: 5, top: 0, other: 3 }
    const items = [node('base'), node('other'), node('top', ['base'])]
    expect(ids(dependencyOrder(items, (item) => rankOf[item.id] ?? 0))).toEqual(['base', 'top', 'other'])
  })

  it('lifts_through_a_chain_so_no_rank_puts_a_step_above_its_dependency', () => {
    const rankOf: Record<string, number> = { a: 9, b: 9, c: 0 }
    const items = [node('a'), node('b', ['a']), node('c', ['b'])]
    expect(ids(dependencyOrder(items, (item) => rankOf[item.id] ?? 0))).toEqual(['a', 'b', 'c'])
  })
})

describe('parallelGroups', () => {
  it('groups_the_steps_that_share_a_layer', () => {
    expect(parallelGroups(demo, dependencyOrder(demo))).toEqual([
      { layer: 0, ids: ['i1', 'i3', 'i4', 'i7'] },
      { layer: 1, ids: ['i2', 'i5', 'i6'] }
    ])
  })

  it('gives_a_layer_of_one_no_group', () => {
    const chain = [node('a'), node('b', ['a']), node('c', ['b'])]
    expect(parallelGroups(chain, chain)).toEqual([])
  })

  it('gives_no_group_when_no_step_has_a_dependency', () => {
    const flat = [node('a'), node('b'), node('c')]
    expect(parallelGroups(flat, flat)).toEqual([])
  })

  it('treats_a_dependency_on_an_unknown_id_as_no_dependency', () => {
    const items = [node('a', ['gone']), node('b')]
    expect(parallelGroups(items, items)).toEqual([])
  })

  it('reads_layers_from_the_whole_list_so_hiding_a_step_does_not_move_a_layer', () => {
    const all = [node('i1'), node('i2', ['i1']), node('i3', ['i2']), node('i4', ['i2'])]
    expect(parallelGroups(all, all.slice(1))).toEqual([{ layer: 2, ids: ['i3', 'i4'] }])
  })

  it('drops_a_group_that_hiding_leaves_with_one_step', () => {
    const all = [node('i1'), node('i2'), node('i3', ['i1'])]
    expect(parallelGroups(all, all.filter((item) => item.id !== 'i2'))).toEqual([])
  })

  it('splits_a_run_where_the_break_key_changes', () => {
    const all = [node('i1'), node('i2'), node('i3'), node('i4', ['i1'])]
    const heading: Record<string, string> = { i1: 'Today', i2: 'Today', i3: 'Later', i4: 'Later' }
    expect(parallelGroups(all, all.slice(0, 3), (item) => heading[item.id] ?? '')).toEqual([{ layer: 0, ids: ['i1', 'i2'] }])
  })

  it('does_not_join_two_runs_of_one_layer_separated_by_another_layer', () => {
    const all = [node('i1'), node('i2', ['i1']), node('i3')]
    expect(parallelGroups(all, all)).toEqual([])
  })

  it('skips_a_shown_item_that_is_not_in_the_list', () => {
    const all = [node('i1'), node('i2', ['i1'])]
    expect(parallelGroups(all, [node('x'), node('y')])).toEqual([])
  })

  it('never_brackets_a_loop_member_or_a_step_waiting_on_one', () => {
    // a and b wait on each other, c waits on a: their layers are arbitrary, so they must not join d and e in layer 0 or 1.
    const a = node('a', ['b'])
    const b = node('b', ['a'])
    const [c, d, e] = [node('c', ['a']), node('d'), node('e')] as const
    const all = [a, b, c, d, e]
    const layers = dependencyLayers(all)
    expect(layers.get('b')).toBe(0)
    expect(layers.get('c')).toBe(2)
    expect(parallelGroups(all, [d, b, e])).toEqual([])
    expect(parallelGroups(all, dependencyOrder(all))).toEqual([{ layer: 0, ids: ['d', 'e'] }])
  })
})

describe('checklistParallelGroups', () => {
  it('is_the_groups_of_the_whole_list_in_dependency_order', () => {
    expect(checklistParallelGroups(demo)).toEqual(parallelGroups(demo, dependencyOrder(demo)))
    expect(checklistParallelGroups(demo)).toEqual([
      { layer: 0, ids: ['i1', 'i3', 'i4', 'i7'] },
      { layer: 1, ids: ['i2', 'i5', 'i6'] }
    ])
  })

  it('has_no_group_for_a_chain', () => {
    expect(checklistParallelGroups([node('a'), node('b', ['a'])])).toEqual([])
  })
})

describe('parallelGroupName', () => {
  it('names_the_group_with_hashed_ids_in_the_given_order', () => {
    expect(parallelGroupName(['i5', 'i6'])).toBe('Can run in parallel: #i5, #i6')
  })
})

describe('dependencyChain', () => {
  const line = [node('a'), node('b', ['a']), node('c', ['b']), node('d', ['c'])]

  it('follows_more_than_one_hop_both_ways', () => {
    expect(dependencyChain(line, 'b')).toEqual({ dependsOn: ['a'], dependents: ['c', 'd'], edges: ['a>b', 'b>c', 'c>d'] })
  })

  it('leaves_out_a_step_that_only_shares_a_neighbour', () => {
    // i4 also feeds i5 but is not above or below i3, so neither it nor its edge is in i3's chain.
    expect(dependencyChain(demo, 'i3')).toEqual({ dependsOn: [], dependents: ['i5', 'i6'], edges: ['i3>i5', 'i3>i6'] })
  })

  it('walks_a_diamond_through_both_branches', () => {
    const diamond = [node('i1'), node('i2', ['i1']), node('i3', ['i1']), node('i4', ['i2', 'i3'])]
    expect(dependencyChain(diamond, 'i4')).toEqual({ dependsOn: ['i1', 'i2', 'i3'], dependents: [], edges: ['i1>i2', 'i1>i3', 'i2>i4', 'i3>i4'] })
    expect(dependencyChain(diamond, 'i2').edges).toEqual(['i1>i2', 'i2>i4'])
  })

  it('ends_on_a_loop_and_still_names_each_member_once', () => {
    const chain = dependencyChain([node('a', ['b']), node('b', ['a'])], 'a')
    expect(chain.dependsOn).toEqual(['b'])
    expect(chain.dependents).toEqual(['b'])
  })

  it('ignores_a_dependency_that_is_not_in_the_list', () => {
    expect(dependencyChain([node('a', ['gone']), node('b', ['a'])], 'a')).toEqual({ dependsOn: [], dependents: ['b'], edges: ['a>b'] })
  })

  it('is_empty_for_an_unknown_id_and_for_a_step_with_no_links', () => {
    expect(dependencyChain(line, 'x')).toEqual({ dependsOn: [], dependents: [], edges: [] })
    expect(dependencyChain([node('a'), node('b')], 'a')).toEqual({ dependsOn: [], dependents: [], edges: [] })
  })

  it('lists_ids_in_list_order_whatever_order_the_links_were_written_in', () => {
    const items = [node('a'), node('b'), node('c', ['b', 'a'])]
    expect(dependencyChain(items, 'c').dependsOn).toEqual(['a', 'b'])
  })

  it('does_not_change_its_input', () => {
    const items = [node('a'), node('b', ['a'])]
    const before = JSON.stringify(items)
    dependencyChain(items, 'a')
    expect(JSON.stringify(items)).toBe(before)
  })
})

describe('graph columns', () => {
  it('are_the_layers_and_keep_creation_order_inside_a_column', () => {
    // i7 is created last but is a root i5 waits on: it sits in column 0 after i4, not ahead of the earlier steps.
    expect(layoutLayers(demo)).toEqual([
      ['i1', 'i3', 'i4', 'i7'],
      ['i2', 'i5', 'i6']
    ])
  })
})
