import { describe, expect, it } from 'vitest'
import { UNPRICED_RANK, costShareSortValue, formatEstCost, formatMinutes, formatPercent } from './format'

describe('formatPercent for a cost share', () => {
  it('formats a fraction of spend as a percentage', () => {
    expect(formatPercent(0.25)).toBe('25%')
    expect(formatPercent(0.04)).toBe('4.0%')
  })

  it('shows 0% for a tool that cost nothing when others were priced', () => {
    expect(formatPercent(0)).toBe('0%')
  })
})

describe('costShareSortValue', () => {
  it('ranks an unpriced row below a priced 0%', () => {
    expect(costShareSortValue(undefined)).toBe(UNPRICED_RANK)
    expect(costShareSortValue(undefined)).toBeLessThan(costShareSortValue(0))
  })
})

describe('formatMinutes', () => {
  it('says "0 min" for none and "<1 min" for a sliver, so a used mode never reads as zero', () => {
    expect(formatMinutes(0)).toBe('0\u00a0min')
    expect(formatMinutes(0.4)).toBe('<1\u00a0min')
  })

  it('shows whole and tenth minutes under an hour', () => {
    expect(formatMinutes(2)).toBe('2\u00a0min')
    expect(formatMinutes(59.5)).toBe('59.5\u00a0min')
  })

  it('switches to hours without printing "60 min"', () => {
    expect(formatMinutes(59.96)).toBe('1\u00a0h')
    expect(formatMinutes(61)).toBe('1\u00a0h 1\u00a0min')
    expect(formatMinutes(600)).toBe('10\u00a0h')
  })

  it('joins every figure to its unit with a non-breaking space so a narrow card never wraps between them', () => {
    for (const minutes of [0, 0.4, 1.5, 59.5, 61, 600]) {
      expect(formatMinutes(minutes)).not.toMatch(/\d [a-z]/)
      expect(formatMinutes(minutes)).not.toMatch(/< ?1 min/)
    }
    expect(formatMinutes(1.5)).toBe('1.5\u00a0min')
  })
})

describe('formatEstCost', () => {
  it('says Unknown, never $0.00, when no row could be priced', () => {
    expect(formatEstCost(null, 0)).toBe('Est. Unknown')
  })

  it('labels a fully priced total as an estimate', () => {
    expect(formatEstCost(1.5, 0)).toBe('Est. $1.50')
  })

  it('adds "+ unknown" when some rows could not be priced, capitalised like the other branches', () => {
    expect(formatEstCost(1.5, 2)).toBe('Est. $1.50 + unknown')
  })
})
