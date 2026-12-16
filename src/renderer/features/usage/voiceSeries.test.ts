import { describe, expect, it } from 'vitest'
import type { VoiceDayRow } from '../../../shared/ipc-usage'
import { LOCAL_SERIES, voiceDayChart } from './voiceSeries'

const row = (day: string, provider: 'gemini' | 'local', model: string, minutes: number): VoiceDayRow => ({
  day,
  mode: 'live',
  provider,
  model,
  minutes,
  audioTokens: 0,
  estCostUsd: null
})

describe('voiceDayChart', () => {
  it('stacks one series per Gemini model, biggest first, with Local always last', () => {
    const chart = voiceDayChart([row('2026-12-15', 'local', 'whisper', 50), row('2026-12-15', 'gemini', 'small', 1), row('2026-12-16', 'gemini', 'big', 9)])

    expect(chart.series.map((s) => s.name)).toEqual(['big', 'small', LOCAL_SERIES])
  })

  it('sums rows of one day into one bucket per day in date order, filling zeros', () => {
    const chart = voiceDayChart([row('2026-12-16', 'gemini', 'big', 2), row('2026-12-15', 'gemini', 'big', 1), row('2026-12-16', 'gemini', 'big', 3), row('2026-12-16', 'local', 'x', 4)])

    expect(chart.buckets.map((b) => b.values)).toEqual([
      [1, 0],
      [5, 4]
    ])
  })

  it('gives an empty chart for no rows', () => {
    expect(voiceDayChart([])).toEqual({ series: [], buckets: [] })
  })
})
