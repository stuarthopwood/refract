// Spec 060 S2-10: the eight headline cards. Spend is USD (the only unit every provider shares);
// AI credits are Copilot-only, so the credits card says so rather than showing a misleading zero.
// `stacked` is the narrow-column layout (Session usage panel): four cards in a tight grid and the
// cache hit rate, tool-error rate and Avg spend per call on one muted line.
import type { ReactNode } from 'react'
import { StatCard, type StatCardTrend } from '@/components/StatCard'
import { Sparkline } from '@/components/ui/chart'
import type { UsageSummary, UsageTimeBucket } from '../../../shared/ipc-usage'
import { spendSparkline, tokenSparkline } from './chartSeries'
import { summaryCaptions } from './captions'
import { formatCompact, formatInt, formatPercent, formatUsd, formatUsdPerCall } from './format'
import { spendPerCall } from './averages'
import { NoData } from './NoData'
import { summaryTrends } from './trend'

/** Refract's own rate and repair count, or nothing when none of its calls has a result in the window. */
function refractCaption(summary: UsageSummary): string {
  if (summary.refractResolved === 0) return ''
  const rate = formatPercent(summary.refractErrors / summary.refractResolved)
  const repaired = summary.refractRepaired > 0 ? ` ${formatInt(summary.refractRepaired)} repaired before running.` : ''
  return `Refract's own tools: ${rate} failed over ${formatInt(summary.refractResolved)}.${repaired}`
}

interface HeadlineCardsProps {
  summary: UsageSummary
  jokes: boolean
  layout?: 'grid' | 'stacked'
  /** The interval of equal length just before the range; absent or null shows no trends (`all`, an open custom range). */
  previous?: UsageSummary | null
  /** The spend and token tiles draw these as a sparkline once there are two points. */
  buckets?: UsageTimeBucket[]
  bucket?: 'day' | 'hour'
}

export function HeadlineCards({ summary, jokes, layout = 'grid', previous = null, buckets = [], bucket = 'day' }: HeadlineCardsProps) {
  const captions = summaryCaptions(summary, jokes)
  const trends = summaryTrends(summary, previous)
  const stacked = layout === 'stacked'
  const unit = bucket === 'day' ? 'day' : 'hour'
  const spend = spendSparkline(buckets, bucket)
  const tokens = tokenSparkline(buckets, bucket)
  const cards: Array<{ label: string; value: string; caption: string; trend: StatCardTrend | null; visual?: ReactNode }> = [
    {
      label: 'Spend',
      value: formatUsd(summary.spendUsd),
      caption: captions.spend,
      trend: trends.spend,
      visual: spend.values.length > 1 && <Sparkline label={`Spend per ${unit}`} {...spend} formatValue={formatUsd} />
    },
    { label: 'AI credits', value: formatInt(summary.credits), caption: captions.credits || 'Copilot models only', trend: trends.credits },
    { label: 'Model calls', value: formatInt(summary.calls), caption: captions.calls, trend: trends.calls },
    {
      label: 'Total tokens',
      value: formatCompact(summary.totalTokens),
      caption: captions.tokens,
      trend: trends.tokens,
      visual: tokens.values.length > 1 && <Sparkline label={`Tokens per ${unit}`} {...tokens} formatValue={formatCompact} />
    },
    { label: 'Cache hit rate', value: formatPercent(summary.cacheHitRate), caption: captions.cache, trend: trends.cacheHitRate },
    { label: 'Average context per call', value: formatCompact(summary.avgContextPerCall), caption: captions.context, trend: trends.context },
    { label: 'Tool calls', value: formatInt(summary.toolCalls), caption: captions.tools, trend: trends.toolCalls },
    {
      label: 'Tool error rate',
      value: formatPercent(summary.toolErrorRate),
      caption: [captions.toolErrors, `Over ${formatInt(summary.toolResolved)} calls with a result.`, refractCaption(summary)].filter(Boolean).join(' '),
      trend: trends.toolErrorRate
    }
  ]
  if (stacked) {
    const perCall = spendPerCall(summary)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
          {cards.slice(0, 4).map((card) => (
            <StatCard key={card.label} label={card.label} value={card.value} />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          <span className="whitespace-nowrap">Cache hit rate {formatPercent(summary.cacheHitRate)}</span> ·{' '}
          <span className="whitespace-nowrap">Tool error rate {formatPercent(summary.toolErrorRate)}</span> ·{' '}
          <span className="whitespace-nowrap">Avg spend per call {perCall === null ? <NoData /> : formatUsdPerCall(perCall)}</span>
        </p>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4">
      {cards.map((card) => (
        <StatCard key={card.label} label={card.label} value={card.value} caption={card.caption} trend={card.trend} visual={card.visual} />
      ))}
    </div>
  )
}