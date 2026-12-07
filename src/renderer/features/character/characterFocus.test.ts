import { afterEach, describe, expect, it, vi } from 'vitest'
import { claimControlFocus, requestControlFocus } from './characterFocus'

afterEach(() => vi.useRealTimers())

describe('requestControlFocus', () => {
  it('Given an unclaimed request, When the wait lapses, Then the fallback runs once', () => {
    vi.useFakeTimers()
    const fallback = vi.fn()
    requestControlFocus('s1', 'hide', 2000, fallback)
    vi.advanceTimersByTime(1999)
    expect(fallback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('Given a request, When the named control claims it, Then the fallback never runs', () => {
    vi.useFakeTimers()
    const fallback = vi.fn()
    requestControlFocus('s2', 'hide', 2000, fallback)
    expect(claimControlFocus('s2', 'hide')).toBe(true)
    vi.advanceTimersByTime(5000)
    expect(fallback).not.toHaveBeenCalled()
  })
})
