// Issue #2036: spend split by agent kind (Main, Sub-agents, Advisor), beside the Spend chart. The
// rows come from `usage.breakdown` by agent under the active Usage filters, so a filter that
// excludes a kind shows it at $0.00 in the legend rather than dropping it.
import { ScreenSection } from '@/components/ScreenSection'
import { Donut, useChartView } from '@/components/ui/chart'
import type { UsageBreakdownRow } from '../../../shared/ipc-usage'
import { formatPercent, formatUsd } from './format'

export function AgentSplitChart({ rows, loading }: { rows: UsageBreakdownRow[]; loading?: boolean }) {
  const total = rows.reduce((sum, r) => sum + r.usd, 0)
  const empty = total <= 0
  const view = useChartView(loading === true || empty)
  return (
    <ScreenSection title="Spend by agent" loading={loading} empty={empty ? 'No spend in this range.' : null} actions={view.toggle}>
      <Donut
        title="Spend by agent"
        view={view}
        summary={`Spend by agent kind: ${rows.map((r) => `${r.label} ${formatUsd(r.usd)}, ${formatPercent(r.usd / total)}`).join('; ')}.`}
        slices={rows.map((r) => ({ label: r.label, value: r.usd }))}
        formatValue={formatUsd}
        formatShare={formatPercent}
        labelHeader="Agent"
      />
    </ScreenSection>
  )
}
