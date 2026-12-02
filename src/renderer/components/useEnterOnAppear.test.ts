// Spec 001 FR-506 (#2110): only a row that arrived live a moment ago fades in; restored history never does.
import { describe, expect, it } from 'vitest'
import { isFreshRow } from './useEnterOnAppear'

const NOW = 1_000_000

describe('isFreshRow', () => {
  it('is true for a row that arrived just now, by epoch or ISO time', () => {
    expect(isFreshRow(NOW - 500, NOW)).toBe(true)
    expect(isFreshRow(new Date(NOW - 500).toISOString(), NOW)).toBe(true)
  })

  it('is false once the row is older than the window, so a reloaded backlog never animates', () => {
    expect(isFreshRow(NOW - 3000, NOW)).toBe(false)
    expect(isFreshRow(NOW - 60_000, NOW)).toBe(false)
  })

  it('is false without an arrival time, as for rows restored from history', () => {
    expect(isFreshRow(undefined, NOW)).toBe(false)
  })

  it('is false for a time in the future', () => {
    expect(isFreshRow(NOW + 1, NOW)).toBe(false)
  })
})
