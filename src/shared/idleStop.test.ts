import { describe, expect, it } from 'vitest'
import {
  DEFAULT_IDLE_STOP_MINUTES,
  IDLE_STOP_PRESETS,
  idleStopMinutesOf,
  isWakeableStop,
  MAX_IDLE_STOP_MINUTES,
  MIN_IDLE_STOP_MINUTES
} from './idleStop'

describe('isWakeableStop', () => {
  it.each([
    [undefined, true],
    ['not-started', true],
    ['idle-timeout', true],
    ['worktree-missing', false],
    ['agent-exited', false],
    ['start-failed', false]
  ])('says %s wakes: %s', (reason, wakes) => {
    expect(isWakeableStop(reason)).toBe(wakes)
  })

  it('does_not_treat_an_unknown_reason_as_wakeable', () => {
    expect(isWakeableStop('')).toBe(false)
    expect(isWakeableStop('idle-timeout ')).toBe(false)
  })
})

describe('idleStopMinutesOf', () => {
  it('reads_a_row_from_before_the_setting_as_the_default_not_as_never', () => {
    expect(idleStopMinutesOf({})).toBe(DEFAULT_IDLE_STOP_MINUTES)
  })

  it('keeps_an_explicit_never', () => {
    expect(idleStopMinutesOf({ idleStopMinutes: null })).toBeNull()
  })

  it('keeps_a_stored_number', () => {
    expect(idleStopMinutesOf({ idleStopMinutes: 15 })).toBe(15)
  })
})

describe('idle stop bounds', () => {
  // The backend settings validate against these same numbers; pinning the literals keeps a one-sided
  // change from passing the range checks below, which only compare the constants to each other.
  it('pins_the_bounds_and_default_to_the_values_the_backend_enforces', () => {
    expect(MIN_IDLE_STOP_MINUTES).toBe(5)
    expect(DEFAULT_IDLE_STOP_MINUTES).toBe(60)
    expect(MAX_IDLE_STOP_MINUTES).toBe(10_080)
  })

  it('keeps_the_default_inside_the_bounds_the_backend_accepts', () => {
    expect(DEFAULT_IDLE_STOP_MINUTES).toBeGreaterThanOrEqual(MIN_IDLE_STOP_MINUTES)
    expect(DEFAULT_IDLE_STOP_MINUTES).toBeLessThanOrEqual(MAX_IDLE_STOP_MINUTES)
  })

  it('offers_only_presets_the_backend_would_accept_plus_never', () => {
    const numeric = IDLE_STOP_PRESETS.flatMap((preset) => (preset.minutes === null ? [] : [preset.minutes]))
    expect(IDLE_STOP_PRESETS.filter((preset) => preset.minutes === null)).toHaveLength(1)
    for (const minutes of numeric) {
      expect(minutes).toBeGreaterThanOrEqual(MIN_IDLE_STOP_MINUTES)
      expect(minutes).toBeLessThanOrEqual(MAX_IDLE_STOP_MINUTES)
    }
  })

  it('lists_presets_once_each_and_in_ascending_order_with_the_default_among_them', () => {
    const numeric = IDLE_STOP_PRESETS.flatMap((preset) => (preset.minutes === null ? [] : [preset.minutes]))
    expect(numeric).toEqual([...numeric].sort((a, b) => a - b))
    expect(new Set(numeric).size).toBe(numeric.length)
    expect(numeric).toContain(DEFAULT_IDLE_STOP_MINUTES)
  })
})
