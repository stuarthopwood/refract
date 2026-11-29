import { describe, expect, it } from 'vitest'
import { isFocusLost, shouldFocusReadinessRoot } from './readinessFocus'

const base = { wasRechecking: true, rechecking: false, allPass: true, focusLost: true }

describe('shouldFocusReadinessRoot (#71)', () => {
  it('moves focus to the heading when a re-check ends all-pass and the button took focus with it', () => {
    // Mutation: drop the wasRechecking guard, which would steal focus on the first automatic run.
    expect(shouldFocusReadinessRoot(base)).toBe(true)
  })

  it('does nothing on the initial run, which was never a re-check', () => {
    expect(shouldFocusReadinessRoot({ ...base, wasRechecking: false })).toBe(false)
  })

  it('waits while the re-check is still running', () => {
    expect(shouldFocusReadinessRoot({ ...base, rechecking: true })).toBe(false)
  })

  it('leaves focus on the failing step when the re-check fails again', () => {
    expect(shouldFocusReadinessRoot({ ...base, allPass: false })).toBe(false)
  })

  it('does not steal focus the developer already moved elsewhere', () => {
    expect(shouldFocusReadinessRoot({ ...base, focusLost: false })).toBe(false)
  })
})

describe('isFocusLost', () => {
  it('treats null and <body> as lost, anything else as held', () => {
    const body = { tag: 'body' } as unknown as Element
    const button = { tag: 'button' } as unknown as Element
    expect(isFocusLost(null, body)).toBe(true)
    expect(isFocusLost(body, body)).toBe(true)
    expect(isFocusLost(button, body)).toBe(false)
  })
})
