// Voice minutes by day for the stacked chart: one series per Gemini model plus Local on its own.
import type { VoiceDayRow } from '../../../shared/ipc-usage'

export const LOCAL_SERIES = 'Local'

/** `2026-12-16` as a short local date; the host already grouped by local day, so no zone shift. */
export function formatVoiceDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function voiceDayChart(rows: VoiceDayRow[]): {
  series: { name: string }[]
  buckets: { label: string; values: number[] }[]
} {
  const totals = new Map<string, number>()
  for (const row of rows) {
    const name = row.provider === 'local' ? LOCAL_SERIES : row.model
    totals.set(name, (totals.get(name) ?? 0) + row.minutes)
  }
  const names = [...totals.keys()].filter((n) => n !== LOCAL_SERIES).sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0))
  if (totals.has(LOCAL_SERIES)) names.push(LOCAL_SERIES)
  const days = [...new Set(rows.map((r) => r.day))].sort()
  const buckets = days.map((day) => {
    const values = names.map(() => 0)
    for (const row of rows) {
      if (row.day !== day) continue
      const at = names.indexOf(row.provider === 'local' ? LOCAL_SERIES : row.model)
      values[at] = (values[at] ?? 0) + row.minutes
    }
    return { label: formatVoiceDay(day), values }
  })
  return { series: names.map((name) => ({ name })), buckets }
}
