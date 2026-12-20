import { describe, expect, it } from 'vitest'
import { formatElapsed, formatElapsedCompact } from './formatElapsed'

describe('formatElapsedCompact', () => {
  it.each([
    [4_000, '4s'],
    [59_000, '59s'],
    [60_000, '1m'],
    [3_544_000, '59m'],
    [3_599_000, '59m'],
    [3_600_000, '1h'],
    [7_380_000, '2h'],
    [10_740_000, '2h'],
    [86_340_000, '23h'],
    [359_940_000, '99h'],
    [442_800_000, '123h']
  ])('writes %d ms as %s', (ms, text) => {
    expect(formatElapsedCompact(ms)).toBe(text)
  })

  it('reads a span that rounds up to the hour as "1h", never "60m"', () => {
    expect(formatElapsedCompact(3_599_600)).toBe('1h')
  })

  it('leaves the full form for the label assistive tech and the tooltip read', () => {
    expect(formatElapsed(3_544_000)).toBe('59m 4s')
    expect(formatElapsed(359_940_000)).toBe('99h 59m')
  })
})
