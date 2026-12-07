import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTransientFlag } from './use-transient-flag'

describe('createTransientFlag (#71)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('raises on show and lowers itself after the timeout', () => {
    const states: boolean[] = []
    const flag = createTransientFlag(5000, (on) => states.push(on))

    flag.show()
    vi.advanceTimersByTime(4999)
    expect(states).toEqual([true])
    vi.advanceTimersByTime(1)
    expect(states).toEqual([true, false])
  })

  it('restarts the timeout when shown again', () => {
    // Mutation: leave the first timer running, which lowers the second cue early.
    const states: boolean[] = []
    const flag = createTransientFlag(5000, (on) => states.push(on))

    flag.show()
    vi.advanceTimersByTime(4000)
    flag.show()
    vi.advanceTimersByTime(4000)
    expect(states.at(-1)).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(states.at(-1)).toBe(false)
  })

  it('hide lowers at once and cancels the pending timeout', () => {
    const states: boolean[] = []
    const flag = createTransientFlag(5000, (on) => states.push(on))

    flag.show()
    flag.hide()
    vi.advanceTimersByTime(10_000)
    expect(states).toEqual([true, false])
  })

  it('dispose cancels the timeout so nothing fires after unmount', () => {
    const onChange = vi.fn()
    const flag = createTransientFlag(5000, onChange)

    flag.show()
    flag.dispose()
    vi.advanceTimersByTime(10_000)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
