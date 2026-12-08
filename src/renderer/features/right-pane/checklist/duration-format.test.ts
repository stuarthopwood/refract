import { describe, expect, it } from 'vitest'
import { exactMinutesTitle, formatDuration } from './duration-format'

describe('formatDuration', () => {
  it.each([
    [0, '0 min'],
    [1, '1 min'],
    [59, '59 min'],
    [60, '1h'],
    [95, '1h 35m'],
    [120, '2h'],
    [1439, '23h 59m'],
    [1440, '1d'],
    [2880, '2d'],
    [3381, '2d 8h']
  ])('%i_minutes_reads_%s', (minutes, want) => {
    expect(formatDuration(minutes)).toBe(want)
  })

  it('keeps_the_two_largest_non_zero_units_and_skips_a_zero_one_between_them', () => {
    // Mutation: print the zero hour ("1d 0h") or the third unit ("1d 1h 1m").
    expect(formatDuration(1441)).toBe('1d 1m')
    expect(formatDuration(1500)).toBe('1d 1h')
    expect(formatDuration(1501)).toBe('1d 1h')
  })

  it('never_prints_a_zero_unit_at_the_end', () => {
    expect(formatDuration(1560)).toBe('1d 2h')
    expect(formatDuration(3600)).toBe('2d 12h')
  })

  it('floors_a_fractional_minute', () => {
    expect(formatDuration(59.9)).toBe('59 min')
    expect(formatDuration(95.9)).toBe('1h 35m')
    expect(formatDuration(0.4)).toBe('0 min')
  })
})

describe('exactMinutesTitle', () => {
  it.each([
    [3381, 'overdue', '3381 minutes overdue'],
    [95, 'left', '95 minutes left'],
    [1, 'overdue', '1 minute overdue'],
    [1, 'left', '1 minute left'],
    [0, 'overdue', '0 minutes overdue'],
    [2, 'left', '2 minutes left']
  ] as const)('%i_minutes_%s_reads_%s', (minutes, kind, want) => {
    expect(exactMinutesTitle(minutes, kind)).toBe(want)
  })
})
