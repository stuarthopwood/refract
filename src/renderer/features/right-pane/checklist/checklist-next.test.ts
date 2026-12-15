import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { computeNextId, displayStatus, isWaitingRow } from './checklist-next'

describe('computeNextId', () => {
  it('a_dependency_chain_moves_next_on_when_a_step_completes', () => {
    const chain = (first: 'upcoming' | 'complete') => [makeItem({ id: 'a', status: first }), makeItem({ id: 'b', dependsOn: ['a'] }), makeItem({ id: 'c', dependsOn: ['b'] })]
    expect(computeNextId(chain('upcoming'))).toBe('a')
    expect(computeNextId(chain('complete'))).toBe('b')
  })

  it('independent_steps_take_the_first_in_order', () => {
    expect(computeNextId([makeItem({ id: 'x' }), makeItem({ id: 'y' })])).toBe('x')
  })

  it('a_step_whose_dependency_is_listed_later_waits_so_the_dependency_is_next', () => {
    expect(computeNextId([makeItem({ id: 'late', dependsOn: ['early'] }), makeItem({ id: 'early' })])).toBe('early')
  })

  it('an_agent_set_next_beats_an_earlier_upcoming_step', () => {
    expect(computeNextId([makeItem({ id: 'a' }), makeItem({ id: 'b', status: 'next' })])).toBe('b')
  })

  it('with_two_agent_set_next_steps_the_first_holds', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', status: 'next' }), makeItem({ id: 'c', status: 'next' })]
    expect(computeNextId(items)).toBe('b')
    expect(items.map((item) => displayStatus(item, 'b'))).toEqual(['upcoming', 'next', 'upcoming'])
  })

  it('an_agent_set_next_that_waits_on_an_open_step_does_not_hold_the_badge', () => {
    const items = [makeItem({ id: 'a' }), makeItem({ id: 'b', status: 'next', dependsOn: ['a'] })]
    expect(computeNextId(items)).toBe('a')
    expect(displayStatus(items[1]!, 'a')).toBe('upcoming')
  })

  it.each(['in_progress', 'blocked'] as const)('steps_waiting_on_a_%s_step_never_take_the_badge_and_that_step_does_not_either', (status) => {
    expect(computeNextId([makeItem({ id: 'a', status }), makeItem({ id: 'b', dependsOn: ['a'] })])).toBeNull()
  })

  it('an_in_progress_step_is_skipped_for_an_independent_upcoming_one', () => {
    expect(computeNextId([makeItem({ id: 'a', status: 'in_progress' }), makeItem({ id: 'b' })])).toBe('b')
  })

  it('every_step_complete_returns_none', () => {
    expect(computeNextId([makeItem({ id: 'a', status: 'complete' }), makeItem({ id: 'b', status: 'complete' })])).toBeNull()
  })

  it('a_dependency_cycle_returns_without_looping', () => {
    const items = [makeItem({ id: 'a', dependsOn: ['b'] }), makeItem({ id: 'b', dependsOn: ['a'] })]
    expect(computeNextId(items)).toBeNull()
    expect(computeNextId([...items, makeItem({ id: 'free' })])).toBe('free')
  })

  it('an_unknown_dependency_id_does_not_block_a_step', () => {
    expect(computeNextId([makeItem({ id: 'a', dependsOn: ['gone'] })])).toBe('a')
  })

  it('an_empty_list_returns_none', () => {
    expect(computeNextId([])).toBeNull()
  })

  it('never_changes_the_stored_status_or_order', () => {
    const items = [makeItem({ id: 'a', status: 'next' }), makeItem({ id: 'b' })]
    computeNextId(items)
    expect(items.map((item) => `${item.id}:${item.status}`)).toEqual(['a:next', 'b:upcoming'])
  })

  it('an_overdue_step_listed_later_does_not_take_the_badge_from_the_stored_order', () => {
    const overdue = makeItem({ id: 'late', timeBox: { kind: 'due', at: new Date(2000, 0, 1).toISOString() } })
    expect(computeNextId([makeItem({ id: 'first' }), overdue])).toBe('first')
  })
})

describe('displayStatus', () => {
  it('only_a_stored_next_that_lost_the_badge_reads_as_upcoming', () => {
    expect(displayStatus(makeItem({ id: 'a', status: 'next' }), 'a')).toBe('next')
    expect(displayStatus(makeItem({ id: 'a', status: 'next' }), 'z')).toBe('upcoming')
    expect(displayStatus(makeItem({ id: 'a', status: 'next' }), null)).toBe('upcoming')
  })

  it('other_statuses_are_shown_as_stored_and_an_upcoming_holder_is_not_changed', () => {
    for (const status of ['upcoming', 'in_progress', 'blocked', 'complete'] as const) expect(displayStatus(makeItem({ id: 'a', status }), 'a')).toBe(status)
  })
})

describe('isWaitingRow', () => {
  const waiting = (status: 'upcoming' | 'next' | 'in_progress' | 'blocked') => makeItem({ id: 'a', status, dependsOn: ['b'], waitingOn: ['b'] })

  it('an_upcoming_row_with_an_open_dependency_that_is_not_next_is_waiting', () => {
    expect(isWaitingRow(waiting('upcoming'), null)).toBe(true)
    expect(isWaitingRow(waiting('upcoming'), 'z')).toBe(true)
  })

  it('a_stored_next_that_lost_the_badge_reads_as_upcoming_so_it_is_waiting', () => {
    expect(isWaitingRow(waiting('next'), 'z')).toBe(true)
  })

  it('the_computed_next_is_never_waiting_even_when_waitingOn_still_lists_a_step', () => {
    // Mutation: drop the Next check; the stored status stays upcoming for a computed Next.
    expect(isWaitingRow(waiting('upcoming'), 'a')).toBe(false)
  })

  it.each(['in_progress', 'blocked'] as const)('a_%s_row_is_never_waiting', (status) => {
    expect(isWaitingRow(waiting(status), null)).toBe(false)
  })

  it('an_upcoming_row_with_nothing_open_is_not_waiting', () => {
    expect(isWaitingRow(makeItem({ id: 'a', dependsOn: ['b'], waitingOn: [] }), null)).toBe(false)
    expect(isWaitingRow(makeItem({ id: 'a' }), null)).toBe(false)
  })
})
