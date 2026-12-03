import { describe, expect, it } from 'vitest'
import type { UsageSummary } from '../../../shared/ipc-usage'
import { pointsTrend, relativeTrend, summaryTrends } from './trend'

const summary: UsageSummary = {
  spendUsd: 12,
  credits: 0,
  calls: 10,
  totalTokens: 1000,
  cacheHitRate: 0.5,
  avgContextPerCall: 100,
  toolCalls: 20,
  toolResolved: 20,
  toolErrorRate: 0.1,
  refractResolved: 0,
  refractErrors: 0,
  refractRepaired: 0,
  activeDays: 2,
  sessions: 3,
  monthToDateUsd: 1,
  monthActiveDays: 2
}

describe('relativeTrend', () => {
  it('says_up_with_the_rounded_percentage', () => {
    expect(relativeTrend(112, 100)).toEqual({ direction: 'up', text: 'Up 12% on the previous period' })
  })

  it('says_down_and_keeps_a_decimal_under_ten_percent', () => {
    expect(relativeTrend(95.5, 100)).toEqual({ direction: 'down', text: 'Down 4.5% on the previous period' })
  })

  it('reads_flat_when_nothing_moved', () => {
    expect(relativeTrend(5, 5)?.direction).toBe('flat')
    expect(relativeTrend(0, 0)?.direction).toBe('flat')
  })

  it('has_no_percentage_from_a_zero_start_but_still_says_up', () => {
    expect(relativeTrend(5, 0)).toEqual({ direction: 'up', text: 'Up from none in the previous period' })
  })

  it('shows_nothing_when_either_side_is_unknown', () => {
    expect(relativeTrend(null, 5)).toBeNull()
    expect(relativeTrend(5, null)).toBeNull()
  })
})

describe('pointsTrend', () => {
  it('reports_a_rate_change_in_percentage_points', () => {
    expect(pointsTrend(0.6, 0.5)).toEqual({ direction: 'up', text: 'Up 10 points on the previous period' })
    expect(pointsTrend(0.4, 0.5)).toEqual({ direction: 'down', text: 'Down 10 points on the previous period' })
  })
})

describe('summaryTrends', () => {
  it('omits_every_trend_without_a_previous_window', () => {
    expect(Object.values(summaryTrends(summary, null)).every((t) => t === null)).toBe(true)
  })

  it('omits_the_rate_trends_when_the_previous_window_had_no_calls_or_results', () => {
    const empty = { ...summary, calls: 0, toolResolved: 0, spendUsd: 0, cacheHitRate: 0, toolErrorRate: 0, avgContextPerCall: 0 }
    const t = summaryTrends(summary, empty)
    expect(t.cacheHitRate).toBeNull()
    expect(t.context).toBeNull()
    expect(t.toolErrorRate).toBeNull()
    expect(t.spendPerCall).toBeNull()
    expect(t.spend?.direction).toBe('up')
  })

  it('trends_spend_per_call_from_the_two_windows', () => {
    const t = summaryTrends({ ...summary, spendUsd: 20, calls: 10 }, { ...summary, spendUsd: 10, calls: 10 })
    expect(t.spendPerCall).toEqual({ direction: 'up', text: 'Up 100% on the previous period' })
  })
})
