import { beforeEach, describe, expect, it } from 'vitest'
import type { GoalView } from '../../shared/ipc-goal'
import { liveGoal, useGoalStore } from './goal-store'

const active: GoalView = { status: 'active', objective: 'ship it', tokensUsed: 10, tokenBudget: null }

describe('useGoalStore', () => {
  beforeEach(() => useGoalStore.setState({ bySession: {} }))

  it('is_unknown_until_omp_speaks', () => {
    expect(useGoalStore.getState().bySession['s1']).toBeUndefined()
  })

  it('stores_the_goal_omp_reported', () => {
    useGoalStore.getState().apply('s1', active)

    expect(useGoalStore.getState().bySession['s1']).toEqual(active)
  })

  it('a_null_update_clears_the_goal_but_stays_known', () => {
    useGoalStore.getState().apply('s1', active)
    useGoalStore.getState().apply('s1', null)

    expect(useGoalStore.getState().bySession['s1']).toBeNull()
  })

  it('keeps_each_session_apart', () => {
    useGoalStore.getState().apply('s1', active)
    useGoalStore.getState().apply('s2', { ...active, status: 'paused' })

    expect(useGoalStore.getState().bySession['s1']?.status).toBe('active')
    expect(useGoalStore.getState().bySession['s2']?.status).toBe('paused')
  })
})

describe('liveGoal', () => {
  it('passes_active_and_paused_goals_through', () => {
    expect(liveGoal(active)).toBe(active)
    expect(liveGoal({ ...active, status: 'paused' })?.status).toBe('paused')
  })

  it('reads_unknown_none_and_complete_as_no_goal', () => {
    expect(liveGoal(undefined)).toBeNull()
    expect(liveGoal(null)).toBeNull()
    expect(liveGoal({ ...active, status: 'complete' })).toBeNull()
  })
})
