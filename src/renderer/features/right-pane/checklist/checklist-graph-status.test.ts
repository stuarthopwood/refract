import { describe, expect, it } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { graphNodeState } from './checklist-graph-status'

describe('graphNodeState', () => {
  it('reads_a_finished_step_as_complete_even_when_it_asked_for_a_value_and_has_none', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'complete', requiresValue: true }), true)).toBe('complete')
  })

  it('reads_a_stored_blocked_step_as_blocked', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'blocked' }), false)).toBe('blocked')
  })

  it('reads_a_step_waiting_on_another_as_blocked_though_its_status_is_open', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'upcoming', waitingOn: ['b'] }), false)).toBe('blocked')
  })

  it('puts_blocked_ahead_of_in_progress_and_of_a_missing_value', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'in_progress', waitingOn: ['b'] }), true)).toBe('blocked')
    expect(graphNodeState(makeItem({ id: 'a', status: 'next', requiresValue: true, waitingOn: ['b'] }), true)).toBe('blocked')
  })

  it('reads_a_step_that_needs_a_value_as_waiting_on_you', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'next', requiresValue: true }), true)).toBe('awaiting_you')
  })

  it('stops_waiting_on_you_once_the_value_is_set', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'next', requiresValue: true, value: '42' }), true)).toBe('open')
  })

  it('reads_an_in_progress_step_as_agent_working_only_while_the_agent_runs', () => {
    const item = makeItem({ id: 'a', status: 'in_progress' })
    expect(graphNodeState(item, true)).toBe('agent_working')
    expect(graphNodeState(item, false)).toBe('in_progress')
  })

  it('reads_in_progress_ahead_of_a_missing_value_because_the_agent_already_has_the_step', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'in_progress', requiresValue: true }), false)).toBe('in_progress')
  })

  it('reads_an_upcoming_or_next_step_with_nothing_in_its_way_as_open', () => {
    expect(graphNodeState(makeItem({ id: 'a', status: 'upcoming' }), true)).toBe('open')
    expect(graphNodeState(makeItem({ id: 'a', status: 'next' }), true)).toBe('open')
  })
})
