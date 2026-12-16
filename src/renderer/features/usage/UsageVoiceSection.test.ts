import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { VoiceDayRow, VoiceModeTotals, VoiceSummary } from '../../../shared/ipc-usage'
import { UsageVoiceSection } from './UsageVoiceSection'
import { formatVoiceDay } from './voiceSeries'

const none: VoiceModeTotals = { geminiMinutes: 0, localMinutes: 0, audioTokens: 0, estCostUsd: null, unknownCostCount: 0, rows: 0 }
const summary = (overrides: Partial<VoiceSummary> = {}): VoiceSummary => ({
  modes: {
    live: { geminiMinutes: 2, localMinutes: 3, audioTokens: 1500, estCostUsd: 0.5, unknownCostCount: 0, rows: 2 },
    dictation: none,
    replies: { geminiMinutes: 1, localMinutes: 0, audioTokens: 10, estCostUsd: 0.25, unknownCostCount: 1, rows: 1 }
  },
  pricingSource: 'https://example.test/pricing',
  hasAny: true,
  ...overrides
})
const day = (overrides: Partial<VoiceDayRow> = {}): VoiceDayRow => ({
  day: '2026-12-16',
  mode: 'live',
  provider: 'gemini',
  model: 'gemini-live',
  minutes: 2,
  audioTokens: 100,
  estCostUsd: 0.5,
  ...overrides
})

function render(props: Partial<Parameters<typeof UsageVoiceSection>[0]> = {}): string {
  return renderToStaticMarkup(createElement(UsageVoiceSection, { voice: summary(), byDay: [day()], filters: { range: '7d' }, ...props }))
}

const TABLE_CAPTION = 'Voice usage by day, mode and model'
const strip = (html: string): string => [...`>${html}<`.matchAll(/>([^<]*)</g)].map((m) => m[1]).join('')
function voiceTable(html: string): string {
  const match = html.match(new RegExp(`<table[^>]*><caption[^>]*>${TABLE_CAPTION}</caption>[\\s\\S]*?</table>`))
  if (!match) throw new Error('voice table not rendered')
  return match[0]
}
const headers = (table: string): string[] => [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => strip(m[1] ?? ''))
const rowCells = (table: string): string[][] =>
  [...(table.split('<tbody>')[1] ?? '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => [...(row[1] ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => strip(m[1] ?? '')))

describe('UsageVoiceSection', () => {
  it('shows Live, Dictation and Spoken replies cards in that order', () => {
    const html = render()

    expect(html.indexOf('>Live<')).toBeGreaterThan(-1)
    expect(html.indexOf('>Live<')).toBeLessThan(html.indexOf('>Dictation<'))
    expect(html.indexOf('>Dictation<')).toBeLessThan(html.indexOf('>Spoken replies<'))
  })

  it('shows minutes, audio tokens, an estimated cost and the Gemini and Local split on a used mode', () => {
    const html = render()

    expect(html).toContain('5\u00a0min')
    expect(html).toContain('1.5K audio tokens')
    expect(html).toContain('Est. $0.50')
    expect(html).toContain('Gemini 2\u00a0min · Local 3\u00a0min')
  })

  it('says "0 min" and "No use in this range" for a mode with no rows', () => {
    const html = render()

    expect(html).toContain('0\u00a0min')
    expect(html).toContain('No use in this range')
  })

  it('says a partly unpriced total is an estimate plus unknown', () => {
    expect(render()).toContain('Est. $0.25 + unknown')
  })

  it('shows the empty state, not the cards, when nothing was recorded', () => {
    const html = render({ voice: summary({ hasAny: false }), byDay: [] })

    expect(html).toContain('No voice usage in this range. It appears here after you use Live, Dictation or Spoken replies.')
    expect(html).not.toContain('Spoken replies<')
  })

  it('skeletons the section while the first load is in flight', () => {
    expect(render({ voice: null, byDay: [], loading: true })).toContain('data-slot="section-skeleton"')
  })

  it('shows Unknown, never $0.00, for a row with no price', () => {
    const html = render({ byDay: [day({ estCostUsd: null })] })

    expect(html).toContain('Unknown')
  })

  it('names that only the date range applies when another filter is set', () => {
    expect(render({ filters: { range: '7d', project: 'r-1' } })).toContain('Voice follows only the date range')
    expect(render()).not.toContain('Voice follows only the date range')
  })

  it('links to the pricing source only when it is an https address', () => {
    expect(render()).toContain('href="https://example.test/pricing"')
    expect(render({ voice: summary({ pricingSource: 'javascript:alert(1)' }) })).not.toContain('javascript:')
  })

  it('draws the voice minutes chart when there is data', () => {
    expect(render()).toContain('aria-label="Voice minutes by day. Arrow keys step through the columns."')
  })

  it('lists the day table with its columns in order', () => {
    expect(headers(voiceTable(render()))).toEqual(['Day', 'Mode', 'Provider', 'Model', 'Minutes', 'Audio tokens', 'Est. cost'])
  })

  it('renders a row with minutes, audio tokens and cost in their units', () => {
    const row = rowCells(voiceTable(render({ byDay: [day({ provider: 'local', model: 'whisper', minutes: 2, audioTokens: 1500, estCostUsd: 0.5 })] })))
    expect(row).toEqual([[formatVoiceDay('2026-12-16'), 'Live', 'Local', 'whisper', '2\u00a0min', '1.5K', '$0.50']])
  })

  it('keeps a local-only mode caption-free instead of "0 audio tokens · Est. $0.00", and keeps the Gemini caption elsewhere', () => {
    const localOnly = { geminiMinutes: 0, localMinutes: 1.5, audioTokens: 0, estCostUsd: 0, unknownCostCount: 0, rows: 1 }
    const html = render({ voice: summary({ modes: { live: localOnly, dictation: none, replies: summary().modes.replies } }) })

    expect(html).not.toContain('>0 audio tokens')
    expect(html).not.toContain('$0.00')
    expect(html).toContain('Local 1.5\u00a0min')
    expect(html).toContain('10 audio tokens · Est. $0.25 + unknown')
  })

  it('keeps the caption when a mode has audio tokens and cost but no Gemini minutes', () => {
    const tokensOnly = { geminiMinutes: 0, localMinutes: 0, audioTokens: 4200, estCostUsd: 0.75, unknownCostCount: 0, rows: 1 }
    const html = render({ voice: summary({ modes: { live: tokensOnly, dictation: none, replies: none } }) })

    expect(html).toContain('4.2K audio tokens · Est. $0.75')
  })

  it('keeps the caption when a Gemini mode has only unpriced rows and no audio tokens', () => {
    const unknownOnly = { geminiMinutes: 2, localMinutes: 0, audioTokens: 0, estCostUsd: null, unknownCostCount: 1, rows: 1 }
    const html = render({ voice: summary({ modes: { live: unknownOnly, dictation: none, replies: none } }) })

    expect(html).toContain('0 audio tokens · Est. Unknown')
  })

  it('states the effective-date rule and that costs are estimates in the footnote', () => {
    const html = render()
    const footnote = strip(html.match(/<p class="text-xs text-muted-foreground">Costs[\s\S]*?<\/p>/)?.[0] ?? '')
    expect(footnote).toContain('estimates')
    expect(footnote).toContain('the rate in force on the day of use')
  })

  it('shows Unknown in the unpriced row cost cell and never $0.00', () => {
    const html = render({ byDay: [day({ estCostUsd: null }), day({ day: '2026-12-15', estCostUsd: 0.5 })] })
    const costs = rowCells(voiceTable(html)).map((cells) => cells[6])
    expect(costs).toContain('Unknown')
    expect(costs).toEqual(expect.arrayContaining(['$0.50']))
    expect(html).not.toContain('$0.00')
  })

  it('says the voice usage could not be loaded, with no cards, table or toggle, when the read failed', () => {
    const html = render({ voice: null, byDay: [], loading: false })
    expect(html).toContain('Voice usage could not be loaded.')
    expect(html).not.toContain('>Live<')
    expect(html).not.toContain(TABLE_CAPTION)
    expect(html).not.toContain('View as table')
  })

  it('offers the chart-as-table toggle only when there is data to show', () => {
    expect(render()).toContain('View as table')
    expect(render({ voice: null, byDay: [], loading: true })).not.toContain('View as table')
    expect(render({ voice: summary({ hasAny: false }), byDay: [] })).not.toContain('View as table')
    expect(render({ voice: null, byDay: [], loading: false })).not.toContain('View as table')
  })

  it('renders no link for a pricing source that is not https', () => {
    const html = render({ voice: summary({ pricingSource: 'http://example.test/pricing' }) })
    expect(html).not.toContain('example.test')
    expect(html).not.toContain('Gemini pricing')
  })

  // The shared chart always mounts one empty sr-only status for its keyboard cursor; the section itself must add no other live region.
  it('adds no live region of its own beyond the shared chart cursor announcement, in any state', () => {
    const chartAnnouncement = '<p role="status" class="sr-only"></p>'
    for (const html of [render(), render({ voice: null, byDay: [], loading: true }), render({ voice: summary({ hasAny: false }), byDay: [] }), render({ voice: null, byDay: [] })]) {
      const own = html.replace(chartAnnouncement, '')
      expect(own).not.toContain('aria-live')
      expect(own).not.toContain('role="status"')
    }
    expect(render()).toContain(chartAnnouncement)
  })
})
