// #1865 T018: the goal marker's label and the row accessible-name part.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GoalView } from '../../../shared/ipc-goal'
import { GoalMarkerView, goalAccessiblePart, goalLabel } from './GoalMarker'

const goal = (status: GoalView['status']): GoalView => ({ status, objective: 'ship', tokensUsed: 0, tokenBudget: null })

describe('goalLabel', () => {
  it('says_paused_only_for_a_paused_goal', () => {
    expect(goalLabel(goal('active'))).toBe('Goal')
    expect(goalLabel(goal('paused'))).toBe('Goal paused')
  })
})

describe('goalAccessiblePart', () => {
  it('names_active_and_paused_goals', () => {
    expect(goalAccessiblePart(goal('active'))).toBe('goal')
    expect(goalAccessiblePart(goal('paused'))).toBe('goal paused')
  })

  it('is_absent_for_a_complete_unknown_or_missing_goal', () => {
    expect(goalAccessiblePart(goal('complete'))).toBeNull()
    expect(goalAccessiblePart(null)).toBeNull()
    expect(goalAccessiblePart(undefined)).toBeNull()
  })
})

describe('GoalMarkerView', () => {
  it('renders_nothing_without_a_goal', () => {
    expect(renderToStaticMarkup(createElement(GoalMarkerView, { goal: null }))).toBe('')
  })

  it('shows_the_paused_label_in_both_shapes', () => {
    expect(renderToStaticMarkup(createElement(GoalMarkerView, { goal: goal('paused') }))).toContain('Goal paused')
    expect(renderToStaticMarkup(createElement(GoalMarkerView, { goal: goal('paused'), compact: true }))).toContain('Goal paused')
  })
})
