import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeItem } from './checklist-fixtures'
import { FAST_TICK_MS, SLOW_TICK_MS, startChecklistClock, tickDelay } from './useChecklistClock'

const T0 = Date.parse('2026-12-04T10:00:00Z')
const running = (minutes: number) =>
  makeItem({ id: 'a', status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes }, alarm: { on: true, warnMinutes: 5 } })

describe('tickDelay', () => {
  it('is_fifteen_seconds_while_nothing_is_near', () => {
    expect(tickDelay([running(60)], T0)).toBe(SLOW_TICK_MS)
    expect(tickDelay([makeItem({ id: 'plain' })], T0)).toBe(SLOW_TICK_MS)
  })

  it('is_a_second_within_two_minutes_of_a_change', () => {
    // The warning is at 55 min, so 54 min in the next change is 60 s away.
    expect(tickDelay([running(60)], T0 + 54 * 60_000)).toBe(FAST_TICK_MS)
    expect(tickDelay([running(60)], T0 + 52 * 60_000)).toBe(SLOW_TICK_MS)
  })
})

describe('startChecklistClock', () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 }))
  afterEach(() => vi.useRealTimers())

  it('ticks_at_once_then_at_the_slow_pace_and_stops_when_cancelled', () => {
    const seen: number[] = []
    const stop = startChecklistClock(() => [running(60)], (now) => seen.push(now))
    expect(seen).toEqual([T0])
    vi.advanceTimersByTime(SLOW_TICK_MS)
    expect(seen).toEqual([T0, T0 + SLOW_TICK_MS])
    stop()
    vi.advanceTimersByTime(SLOW_TICK_MS * 4)
    expect(seen).toHaveLength(2)
  })

  it('speeds_up_when_the_items_it_reads_come_near_a_change', () => {
    const seen: number[] = []
    let minutes = 60
    const stop = startChecklistClock(() => [running(minutes)], (now) => seen.push(now))
    minutes = 1
    vi.advanceTimersByTime(SLOW_TICK_MS)
    vi.advanceTimersByTime(FAST_TICK_MS * 3)
    expect(seen.slice(-3).map((now, i, all) => (i === 0 ? FAST_TICK_MS : now - all[i - 1]!))).toEqual([FAST_TICK_MS, FAST_TICK_MS, FAST_TICK_MS])
    stop()
  })
})
