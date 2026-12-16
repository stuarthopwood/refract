// Voice minutes, audio tokens and estimated cost for Live, Dictation and Spoken replies. Rust
// computes every figure; this view only formats. Voice follows the date range alone.
import { useState } from 'react'
import { ExternalLink } from '@/components/ExternalLink'
import { ScreenSection } from '@/components/ScreenSection'
import { SortableTable, sortRowsBy } from '@/components/SortableTable'
import type { SortableColumn } from '@/components/SortableTable'
import { StatCard } from '@/components/StatCard'
import { StackedBarChart, useChartView } from '@/components/ui/chart'
import type { UsageFilters, VoiceDayRow, VoiceMode, VoiceModeTotals, VoiceSummary } from '../../../shared/ipc-usage'
import { formatCompact, formatEstCost, formatMinutes, formatUsd } from './format'
import { formatVoiceDay, voiceDayChart } from './voiceSeries'

const EMPTY_TEXT = 'No voice usage in this range. It appears here after you use Live, Dictation or Spoken replies.'

const MODE_LABELS: Record<VoiceMode, string> = { live: 'Live', dictation: 'Dictation', replies: 'Spoken replies' }
const MODES = ['live', 'dictation', 'replies'] as const satisfies readonly VoiceMode[]

type Sort = { key: string; dir: 'asc' | 'desc' }

const COLUMNS: SortableColumn<VoiceDayRow>[] = [
  { key: 'day', header: 'Day', sortValue: (r) => r.day, render: (r) => formatVoiceDay(r.day) },
  { key: 'mode', header: 'Mode', sortValue: (r) => MODE_LABELS[r.mode], render: (r) => MODE_LABELS[r.mode] },
  { key: 'provider', header: 'Provider', sortValue: (r) => r.provider, render: (r) => (r.provider === 'gemini' ? 'Gemini' : 'Local') },
  { key: 'model', header: 'Model', sortValue: (r) => r.model, render: (r) => r.model },
  { key: 'minutes', header: 'Minutes', align: 'right', sortValue: (r) => r.minutes, render: (r) => formatMinutes(r.minutes) },
  { key: 'tokens', header: 'Audio tokens', align: 'right', sortValue: (r) => r.audioTokens, render: (r) => formatCompact(r.audioTokens) },
  { key: 'cost', header: 'Est. cost', align: 'right', sortValue: (r) => r.estCostUsd ?? -1, render: (r) => (r.estCostUsd === null ? 'Unknown' : formatUsd(r.estCostUsd)) }
]

// A local-only mode has no audio tokens and no cost, so the caption would only read "0 audio tokens · Est. $0.00".
function modeCaption(totals: VoiceModeTotals): string | undefined {
  if (totals.rows === 0) return 'No use in this range'
  const hasGeminiFigures = totals.audioTokens > 0 || totals.estCostUsd !== 0 || totals.unknownCostCount > 0
  if (!hasGeminiFigures) return undefined
  return `${formatCompact(totals.audioTokens)} audio tokens · ${formatEstCost(totals.estCostUsd, totals.unknownCostCount)}`
}

function ModeCard({ label, totals }: { label: string; totals: VoiceModeTotals }) {
  return (
    <StatCard
      label={label}
      value={formatMinutes(totals.geminiMinutes + totals.localMinutes)}
      caption={modeCaption(totals)}
      detail={totals.rows > 0 ? `Gemini ${formatMinutes(totals.geminiMinutes)} · Local ${formatMinutes(totals.localMinutes)}` : undefined}
    />
  )
}

/** True when a filter the voice figures ignore is set, so the section can say so. */
export const hasNonRangeFilter = (f: UsageFilters): boolean =>
  Boolean(f.project || f.model || f.reasoning || f.agentType || f.sessionDir || f.sessionFile)

interface UsageVoiceSectionProps {
  voice: VoiceSummary | null
  byDay: VoiceDayRow[]
  filters: UsageFilters
  loading?: boolean
}

export function UsageVoiceSection({ voice, byDay, filters, loading }: UsageVoiceSectionProps) {
  const [sort, setSort] = useState<Sort>({ key: 'day', dir: 'desc' })
  const isLoading = loading === true
  const view = useChartView(isLoading || byDay.length === 0)
  const chart = voiceDayChart(byDay)
  const failed = !isLoading && voice === null
  const empty = voice !== null && !voice.hasAny
  const href = voice?.pricingSource.startsWith('https://') ? voice.pricingSource : null
  return (
    <ScreenSection
      title="Voice"
      loading={isLoading}
      error={failed ? 'Voice usage could not be loaded.' : null}
      empty={empty ? EMPTY_TEXT : null}
      note={hasNonRangeFilter(filters) ? 'Voice follows only the date range; the other filters do not apply.' : undefined}
      actions={isLoading || failed || empty ? undefined : view.toggle}
    >
      {voice && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4">
            {MODES.map((mode) => (
              <ModeCard key={mode} label={MODE_LABELS[mode]} totals={voice.modes[mode]} />
            ))}
          </div>
          <StackedBarChart
            title="Voice minutes by day"
            view={view}
            summary={`Voice minutes per day, stacked by model. ${chart.series.map((s) => s.name).join(', ')}.`}
            series={chart.series}
            buckets={chart.buckets}
            formatValue={formatMinutes}
            bucketHeader="Day"
          />
          <SortableTable
            caption="Voice usage by day, mode and model"
            columns={COLUMNS}
            rows={sortRowsBy(byDay, COLUMNS, sort)}
            rowKey={(r) => `${r.day}\u0000${r.mode}\u0000${r.provider}\u0000${r.model}`}
            sort={sort}
            onSortChange={setSort}
          />
          <p className="text-xs text-muted-foreground">
            Costs are estimates from Google's published Gemini prices, using the rate in force on the day of use. Local voice is free.
            {href && (
              <>
                {' '}
                <ExternalLink href={href} className="underline">
                  Gemini pricing
                </ExternalLink>
              </>
            )}
          </p>
        </div>
      )}
    </ScreenSection>
  )
}
