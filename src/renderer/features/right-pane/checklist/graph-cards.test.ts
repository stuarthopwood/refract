import { describe, expect, it } from 'vitest'
import { graphCards, shortWait } from './graph-cards'

interface Step {
  id: string
  text: string
  status: string
  dependsOn?: string[]
  group?: string
}

const step = (id: string, extra: Partial<Step> = {}): Step => ({ id, text: `Task ${id}`, status: 'upcoming', ...extra })
const ids = (items: readonly { id: string }[]): string[] => items.map((item) => item.id)

describe('graphCards', () => {
  it('makes_one_card_per_group_label_in_order_of_first_appearance', () => {
    const cards = graphCards([step('i1', { group: 'Ship' }), step('i2', { group: 'Plan' }), step('i3', { group: 'Ship' })])
    expect(cards.map((card) => card.heading)).toEqual(['Ship', 'Plan'])
    expect(cards.map((card) => ids(card.items))).toEqual([['i1', 'i3'], ['i2']])
  })

  it('puts_steps_without_a_label_in_a_last_other_steps_card', () => {
    const cards = graphCards([step('i1'), step('i2', { group: 'Ship' }), step('i3', { group: '  ' })])
    expect(cards.map((card) => card.heading)).toEqual(['Ship', 'Other steps'])
    expect(ids(cards[1]?.items ?? [])).toEqual(['i1', 'i3'])
  })

  it('has_no_other_steps_card_when_every_step_has_a_label', () => {
    expect(graphCards([step('i1', { group: 'A' }), step('i2', { group: 'B' })]).map((card) => card.heading)).toEqual(['A', 'B'])
  })

  it('makes_one_card_without_a_heading_when_no_step_has_a_label', () => {
    const cards = graphCards([step('i1'), step('i2')])
    expect(cards).toHaveLength(1)
    expect(cards[0]?.heading).toBeNull()
    expect(ids(cards[0]?.items ?? [])).toEqual(['i1', 'i2'])
  })

  it('makes_no_card_for_an_empty_checklist', () => {
    expect(graphCards([])).toEqual([])
  })

  it('lists_a_cards_steps_in_dependency_order', () => {
    // i1 was created first but waits on i2, so i2 comes first.
    const cards = graphCards([step('i1', { group: 'A', dependsOn: ['i2'] }), step('i2', { group: 'A' })])
    expect(ids(cards[0]?.items ?? [])).toEqual(['i2', 'i1'])
  })

  it('brackets_a_parallel_pair_inside_one_card', () => {
    const cards = graphCards([step('i1'), step('i2'), step('i3', { dependsOn: ['i1', 'i2'] }), step('i4', { dependsOn: ['i1', 'i2'] })])
    expect(cards[0]?.groups.map((group) => group.ids)).toEqual([['i1', 'i2'], ['i3', 'i4']])
  })

  it('brackets_nothing_in_a_card_of_one', () => {
    expect(graphCards([step('i1', { group: 'A' }), step('i2', { group: 'B' })]).map((card) => card.groups)).toEqual([[], []])
  })

  it('brackets_a_pair_split_across_two_cards_in_neither', () => {
    const cards = graphCards([step('i1', { group: 'A' }), step('i2', { group: 'B' }), step('i3', { group: 'A', dependsOn: ['i1', 'i2'] })])
    expect(cards.flatMap((card) => card.groups)).toEqual([])
  })

  it('does_not_change_its_input', () => {
    const items = [step('i1', { group: 'A', dependsOn: ['i2'] }), step('i2')]
    const before = JSON.stringify(items)
    graphCards(items)
    expect(JSON.stringify(items)).toBe(before)
  })
})

describe('shortWait', () => {
  const byId = new Map([
    ['i1', { id: 'i1', text: 'Build', status: 'complete' }],
    ['i2', { id: 'i2', text: 'A very long step title that will not fit', status: 'next' }]
  ])

  it('gives_each_dependency_in_the_steps_own_order_and_marks_a_finished_one', () => {
    expect(shortWait(step('i3', { dependsOn: ['i2', 'i1'] }), byId).map((wait) => [wait.id, wait.complete])).toEqual([
      ['i2', false],
      ['i1', true]
    ])
  })

  it('cuts_a_long_title_with_an_ellipsis_and_leaves_a_short_one', () => {
    const [long, short] = shortWait(step('i3', { dependsOn: ['i2', 'i1'] }), byId)
    expect(long?.title).toBe('A very long step title…')
    expect([...(long?.title ?? '')].length).toBeLessThanOrEqual(24)
    expect(short?.title).toBe('Build')
  })

  it('leaves_out_a_dependency_that_is_not_a_step_and_a_step_that_waits_on_nothing', () => {
    expect(shortWait(step('i3', { dependsOn: ['gone'] }), byId)).toEqual([])
    expect(shortWait(step('i4'), byId)).toEqual([])
  })
})
