import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { isOverdue } from './time-box'
import { FAST_TICK_MS, SLOW_TICK_MS, msToNextDue, startChecklistClock, startRailClock, startSharedClock, tickDelay } from './useChecklistClock'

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

  it('is_a_second_within_two_minutes_of_a_scheduled_run_and_of_it_turning_missed', () => {
    const scheduled = makeItem({ id: 'r', timeBox: { kind: 'due', at: '2026-12-04T11:00:00Z' }, autoRun: { when: 'at', at: '2026-12-04T10:30:00Z' } })
    const at = Date.parse('2026-12-04T10:30:00Z')
    expect(tickDelay([scheduled], at - 3 * 60_000)).toBe(SLOW_TICK_MS)
    expect(tickDelay([scheduled], at - 60_000)).toBe(FAST_TICK_MS)
    // The run is 90 s late: the chip flips to missed in 30 s, though the due instant is 30 min away.
    expect(tickDelay([scheduled], at + 90_000)).toBe(FAST_TICK_MS)
    expect(tickDelay([{ ...scheduled, autoRunState: 'ran' }], at - 60_000)).toBe(SLOW_TICK_MS)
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

describe('startRailClock', () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 }))
  afterEach(() => vi.useRealTimers())
  const overdueCount = (items: ChecklistItem[]): number => items.filter((item) => isOverdue(item, useChecklistClockStore.getState().now)).length

  it('arms_one_timeout_to_the_due_instant_and_no_interval', () => {
    const items = [running(15)]
    const stop = startRailClock(() => items, (now) => useChecklistClockStore.setState({ now }))
    expect(vi.getTimerCount()).toBe(1)
    expect(overdueCount(items)).toBe(0)
    vi.advanceTimersByTime(15 * 60_000 - 1)
    expect(overdueCount(items)).toBe(0)
    vi.advanceTimersByTime(1)
    expect(overdueCount(items)).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it('arms_nothing_when_no_unfinished_step_has_a_due_instant_ahead', () => {
    const done = { ...running(15), status: 'complete' as const, completedAt: '2026-12-04T10:05:00Z' }
    const stop = startRailClock(() => [makeItem({ id: 'plain' }), done], () => undefined)
    expect(vi.getTimerCount()).toBe(0)
    stop()
  })

  it('stops_the_pending_timeout_when_cancelled', () => {
    const stop = startRailClock(() => [running(15)], () => undefined)
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('msToNextDue', () => {
  it('is_the_nearest_future_due_of_an_unfinished_step', () => {
    expect(msToNextDue([running(60), running(15)], T0)).toBe(15 * 60_000)
    expect(msToNextDue([running(15)], T0 + 16 * 60_000)).toBeNull()
  })
})

describe('startSharedClock', () => {
  beforeEach(() => vi.useFakeTimers({ now: T0 }))
  afterEach(() => vi.useRealTimers())
  const items = [running(60)]
  const ticks = (panelShown: boolean, windowVisible = true): number[] => {
    const seen: number[] = []
    const stop = startSharedClock(panelShown, windowVisible, () => items, (now) => seen.push(now))
    vi.advanceTimersByTime(SLOW_TICK_MS * 4)
    stop?.()
    return seen
  }

  it('does_not_tick_the_panel_clock_while_the_panel_is_not_shown', () => {
    // Collapsed pane: the 60 min box is 60 min away, so the rail arms one timeout and nothing ticks at 15 s.
    expect(ticks(false)).toEqual([T0])
  })

  it('ticks_the_panel_clock_at_its_pace_while_the_panel_is_shown', () => {
    expect(ticks(true)).toHaveLength(5)
  })

  it('arms_the_rail_clock_only_when_the_panel_is_not_shown', () => {
    vi.setSystemTime(T0)
    const stopHidden = startSharedClock(false, true, () => items, () => undefined)
    expect(vi.getTimerCount()).toBe(1)
    stopHidden?.()
    const stopShown = startSharedClock(true, true, () => items, () => undefined)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(SLOW_TICK_MS)
    expect(vi.getTimerCount()).toBe(1)
    stopShown?.()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('hands_over_with_a_fresh_now_and_never_leaves_the_badge_without_a_writer', () => {
    const seen: number[] = []
    const stopShown = startSharedClock(true, true, () => items, (now) => seen.push(now))
    vi.advanceTimersByTime(30_000)
    stopShown?.()
    const before = seen.length
    const stopRail = startSharedClock(false, true, () => items, (now) => seen.push(now))
    expect(seen.length).toBe(before + 1)
    expect(seen.at(-1)).toBe(T0 + 30_000)
    // The rail's timeout lands on the due instant: the badge is right at 60 min.
    vi.advanceTimersByTime(60 * 60_000 - 30_000)
    expect(seen.at(-1)).toBe(T0 + 60 * 60_000)
    stopRail?.()
  })

  it('stops_ticking_a_hidden_window_and_a_checklist_with_no_timed_step', () => {
    expect(ticks(true, false)).toEqual([])
    const stop = startSharedClock(true, true, () => [makeItem({ id: 'plain' })], () => undefined)
    expect(stop).toBeUndefined()
  })
})
