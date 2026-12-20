import { describe, expect, it } from 'vitest'
import { formatElapsed, formatElapsedCompact } from './formatElapsed'

describe('formatElapsedCompact', () => {
  it.each([
    [4_000, '4s'],
    [59_000, '59s'],
    [60_000, '1m'],
    [3_599_000, '59m'],
    [3_600_000, '1h 0m'],
    [7_380_000, '2h 3m']
  ])('writes %d ms as %s', (ms, text) => {
    expect(formatElapsedCompact(ms)).toBe(text)
  })

  it('never lets rounding up to the hour read as "60m"', () => {
    expect(formatElapsedCompact(3_599_600)).toBe(formatElapsed(3_599_600))
  })
})
