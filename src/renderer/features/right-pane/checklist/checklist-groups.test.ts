import { describe, expect, it } from 'vitest'
import { groupByLabel, type LabelGroup } from './checklist-groups'

interface Step {
  id: string
  group?: string
}
const step = (id: string, group?: string): Step => ({ id, group })
const shape = (groups: readonly LabelGroup<Step>[]): Array<[string | null, string[]]> => groups.map(({ heading, items }) => [heading, items.map((item) => item.id)])

describe('groupByLabel', () => {
  it('makes_one_group_per_label_in_order_of_first_appearance', () => {
    const items = [step('a', 'Ship'), step('b', 'Plan'), step('c', 'Ship')]
    expect(shape(groupByLabel(items, items))).toEqual([
      ['Ship', ['a', 'c']],
      ['Plan', ['b']]
    ])
  })

  it('puts_steps_without_a_label_last_under_other_steps', () => {
    const items = [step('a'), step('b', 'Plan'), step('c', '  ')]
    expect(shape(groupByLabel(items, items))).toEqual([
      ['Plan', ['b']],
      ['Other steps', ['a', 'c']]
    ])
  })

  it('has_no_heading_at_all_when_no_step_has_a_label', () => {
    const items = [step('a'), step('b')]
    expect(shape(groupByLabel(items, items))).toEqual([[null, ['a', 'b']]])
  })

  it('treats_labels_that_differ_only_by_padding_as_one_group', () => {
    const items = [step('a', ' Plan '), step('b', 'Plan')]
    expect(shape(groupByLabel(items, items))).toEqual([['Plan', ['a', 'b']]])
  })

  it('reads_group_membership_from_the_first_list_and_orders_by_the_second', () => {
    const items = [step('a', 'Plan'), step('b', 'Ship'), step('c', 'Plan')]
    expect(shape(groupByLabel(items, [items[2]!, items[1]!, items[0]!]))).toEqual([
      ['Plan', ['c', 'a']],
      ['Ship', ['b']]
    ])
  })
})
