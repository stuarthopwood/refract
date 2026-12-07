// Pure maths for the tile trends (#2037, FR-551): how a figure moved against the previous window of
// equal length. A tile with no prior window or no data on either side gets no trend rather than a
// misleading "0%".
import type { StatCardTrend } from '@/components/StatCard'
import type { UsageSummary } from '../../../shared/ipc-usage'
import { spendPerCall } from './averages'

const SUFFIX = 'on the previous period'

const flat: StatCardTrend = { direction: 'flat', text: `No change ${SUFFIX}` }

/** The relative change of an amount or count. A figure with nothing before it has no percentage to show. */
export function relativeTrend(current: number | null, previous: number | null): StatCardTrend | null {
  if (current === null || previous === null) return null
  if (previous === 0) return current === 0 ? flat : { direction: 'up', text: 'Up from none in the previous period' }
  const percent = ((current - previous) / previous) * 100
  const rounded = Math.abs(percent) < 10 ? Number(percent.toFixed(1)) : Math.round(percent)
  if (rounded === 0) return flat
  const up = rounded > 0
  return { direction: up ? 'up' : 'down', text: `${up ? 'Up' : 'Down'} ${Math.abs(rounded)}% ${SUFFIX}` }
}

/** The change of a rate (0 to 1), in percentage points, since a percentage of a percentage misleads. */
export function pointsTrend(current: number, previous: number): StatCardTrend {
  const points = Number(((current - previous) * 100).toFixed(1))
  if (points === 0) return flat
  const up = points > 0
  return { direction: up ? 'up' : 'down', text: `${up ? 'Up' : 'Down'} ${Math.abs(points)} points ${SUFFIX}` }
}

export type TileTrendKey =
  | 'spend'
  | 'credits'
  | 'calls'
  | 'tokens'
  | 'cacheHitRate'
  | 'context'
  | 'toolCalls'
  | 'toolErrorRate'
  | 'spendPerCall'

/** Each tile's trend, all null when there is no previous window (`all`, an open custom range). */
export function summaryTrends(current: UsageSummary, previous: UsageSummary | null): Record<TileTrendKey, StatCardTrend | null> {
  if (!previous) {
    return { spend: null, credits: null, calls: null, tokens: null, cacheHitRate: null, context: null, toolCalls: null, toolErrorRate: null, spendPerCall: null }
  }
  const bothHaveCalls = current.calls > 0 && previous.calls > 0
  const bothHaveResults = current.toolResolved > 0 && previous.toolResolved > 0
  return {
    spend: relativeTrend(current.spendUsd, previous.spendUsd),
    credits: relativeTrend(current.credits, previous.credits),
    calls: relativeTrend(current.calls, previous.calls),
    tokens: relativeTrend(current.totalTokens, previous.totalTokens),
    cacheHitRate: bothHaveCalls ? pointsTrend(current.cacheHitRate, previous.cacheHitRate) : null,
    context: bothHaveCalls ? relativeTrend(current.avgContextPerCall, previous.avgContextPerCall) : null,
    toolCalls: relativeTrend(current.toolCalls, previous.toolCalls),
    toolErrorRate: bothHaveResults ? pointsTrend(current.toolErrorRate, previous.toolErrorRate) : null,
    spendPerCall: relativeTrend(spendPerCall(current), spendPerCall(previous))
  }
}
