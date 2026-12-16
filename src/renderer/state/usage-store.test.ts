import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageProjectOption } from '../../shared/ipc-usage'
import { projectLabels } from './usage-projects'
import { useUsageStore } from './usage-store'

const project = (id: string, name: string, removed = false): UsageProjectOption => ({ id, name, removed })

describe('usage Project picker labels', () => {
  it('shows each Project by its name, never its id', () => {
    const labels = projectLabels([project('r-1', 'Refract'), project('@personal', 'Personal')])
    expect([...labels.values()]).toEqual(['Refract', 'Personal'])
  })

  it('tells two Projects with one name apart by "(removed)", not by id', () => {
    const labels = projectLabels([project('r-1', 'Refract'), project('r-old', 'Refract', true)])
    expect(labels.get('r-1')).toBe('Refract')
    expect(labels.get('r-old')).toBe('Refract (removed)')
  })

  it('numbers duplicates that are still identical after the qualifier', () => {
    const labels = projectLabels([project('a', 'Refract', true), project('b', 'Refract', true)])
    expect(labels.get('a')).toBe('Refract (removed)')
    expect(labels.get('b')).toBe('Refract (removed) (2)')
  })
})

describe('usage filters stay in memory (#1850)', () => {
  const getPrefs = vi.fn()
  const projects = vi.fn()
  const setPrefs = vi.fn()
  const emptyOk = { ok: true, value: [] }

  beforeEach(() => {
    const api = {
      getPrefs,
      projects,
      setPrefs,
      summary: vi.fn().mockResolvedValue({ ok: false, error: { code: 'x', message: 'x' } }),
      previousSummary: vi.fn().mockResolvedValue({ ok: true, value: null }),
      timeseries: vi.fn().mockResolvedValue(emptyOk),
      tokenMix: vi.fn().mockResolvedValue(emptyOk),
      breakdown: vi.fn().mockResolvedValue(emptyOk),
      errorCategories: vi.fn().mockResolvedValue(emptyOk),
      topSessions: vi.fn().mockResolvedValue(emptyOk),
      calls: vi.fn().mockResolvedValue({ ok: true, value: { rows: [], total: 0 } }),
      frustration: vi.fn().mockResolvedValue({ ok: false, error: { code: 'x', message: 'x' } }),
      budget: vi.fn().mockResolvedValue({ ok: false, error: { code: 'x', message: 'x' } }),
      voiceSummary: vi.fn().mockResolvedValue({ ok: false, error: { code: 'x', message: 'x' } }),
      voiceByDay: vi.fn().mockResolvedValue({ ok: false, error: { code: 'x', message: 'x' } })
    }
    vi.stubGlobal('window', { refract: { usage: api } })
    useUsageStore.setState({ prefsLoaded: false, filters: { range: '7d' } })
    setPrefs.mockReset().mockResolvedValue({ ok: true, value: { jokes: true } })
    projects.mockResolvedValue({ ok: true, value: [project('r-1', 'Refract')] })
  })

  it('ignores filters saved on disk by an earlier version and keeps the Jokes preference', async () => {
    getPrefs.mockResolvedValue({ ok: true, value: { jokes: false, filters: { range: '30d', project: 'r-1' } } })

    await useUsageStore.getState().loadPrefs()

    expect(useUsageStore.getState().filters).toEqual({ range: '7d' })
    expect(useUsageStore.getState().jokes).toBe(false)
    expect(useUsageStore.getState().options.projects).toEqual([project('r-1', 'Refract')])
    expect(setPrefs).not.toHaveBeenCalled()
  })

  it('keeps a changed filter in memory without writing it to disk', () => {
    useUsageStore.getState().setFilters({ range: '30d', project: 'r-1' })

    expect(useUsageStore.getState().filters).toEqual({ range: '30d', project: 'r-1' })
    expect(setPrefs).not.toHaveBeenCalled()
  })

  it('still persists the Jokes preference', async () => {
    await useUsageStore.getState().setJokes(false)

    expect(setPrefs).toHaveBeenCalledWith({ jokes: false })
  })
})

describe('usage agent split (#2036)', () => {
  const row = (id: string, label: string, usd: number) => ({ id, label, calls: 1, tokens: 10, usd, credits: usd * 100 })
  const ok = (value: unknown) => ({ ok: true, value })
  const failed = { ok: false, error: { code: 'x', message: 'x' } }
  const breakdown = vi.fn()

  beforeEach(() => {
    const empty = vi.fn().mockResolvedValue(ok([]))
    const api = {
      projects: vi.fn().mockResolvedValue(ok([])),
      summary: vi.fn().mockResolvedValue(failed),
      previousSummary: vi.fn().mockResolvedValue(ok(null)),
      timeseries: empty,
      tokenMix: empty,
      breakdown,
      errorCategories: empty,
      topSessions: empty,
      calls: vi.fn().mockResolvedValue(ok({ rows: [], total: 0 })),
      frustration: vi.fn().mockResolvedValue(failed),
      budget: vi.fn().mockResolvedValue(failed),
      voiceSummary: vi.fn().mockResolvedValue(failed),
      voiceByDay: vi.fn().mockResolvedValue(failed)
    }
    vi.stubGlobal('window', { refract: { usage: api } })
    useUsageStore.setState({ filters: { range: '7d', agentType: 'main' }, byAgent: [] })
    breakdown.mockReset().mockImplementation((_filters, by: string) => Promise.resolve(by === 'agent' ? ok([row('main', 'Main', 2)]) : ok([])))
  })

  it('asks for the agent breakdown with the active filters and keeps its rows', async () => {
    await useUsageStore.getState().refresh()

    expect(breakdown).toHaveBeenCalledWith({ range: '7d', agentType: 'main' }, 'agent', expect.any(Number))
    expect(useUsageStore.getState().byAgent).toEqual([row('main', 'Main', 2)])
  })

  it('keeps the previous split when the agent query fails', async () => {
    await useUsageStore.getState().refresh()
    breakdown.mockImplementation((_filters, by: string) => Promise.resolve(by === 'agent' ? failed : ok([])))

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().byAgent).toEqual([row('main', 'Main', 2)])
    expect(useUsageStore.getState().error).toBe('x')
  })
})

describe('usage previous-window summary (#2037)', () => {
  const ok = (value: unknown) => ({ ok: true, value })
  const failed = { ok: false, error: { code: 'x', message: 'x' } }
  const previousSummary = vi.fn()

  beforeEach(() => {
    const empty = vi.fn().mockResolvedValue(ok([]))
    const api = {
      projects: vi.fn().mockResolvedValue(ok([])),
      summary: vi.fn().mockResolvedValue(failed),
      previousSummary,
      timeseries: empty,
      tokenMix: empty,
      breakdown: empty,
      errorCategories: empty,
      topSessions: empty,
      calls: vi.fn().mockResolvedValue(ok({ rows: [], total: 0 })),
      frustration: vi.fn().mockResolvedValue(failed),
      budget: vi.fn().mockResolvedValue(failed),
      voiceSummary: vi.fn().mockResolvedValue(failed),
      voiceByDay: vi.fn().mockResolvedValue(failed)
    }
    vi.stubGlobal('window', { refract: { usage: api } })
    useUsageStore.setState({ filters: { range: '7d' }, previousSummary: null })
    previousSummary.mockReset().mockResolvedValue(ok({ spendUsd: 3 }))
  })

  it('asks for the previous window with the active filters and keeps it', async () => {
    await useUsageStore.getState().refresh()

    expect(previousSummary).toHaveBeenCalledWith({ range: '7d' }, expect.any(Number))
    expect(useUsageStore.getState().previousSummary).toEqual({ spendUsd: 3 })
  })

  it('clears the previous window when the range has none, so no trend shows', async () => {
    await useUsageStore.getState().refresh()
    previousSummary.mockResolvedValue(ok(null))

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().previousSummary).toBeNull()
  })

  it('drops a stale previous window when its query fails rather than trend against another range', async () => {
    await useUsageStore.getState().refresh()
    previousSummary.mockResolvedValue(failed)

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().previousSummary).toBeNull()
  })
})

describe('usage voice (#2933)', () => {
  const ok = (value: unknown) => ({ ok: true, value })
  const failed = { ok: false, error: { code: 'x', message: 'x' } }
  const voiceSummary = vi.fn()
  const voiceByDay = vi.fn()
  const summary = vi.fn()
  const frustration = vi.fn()
  const summaryValue = {
    modes: {
      live: { geminiMinutes: 2, localMinutes: 0, audioTokens: 100, estCostUsd: 0.5, unknownCostCount: 0, rows: 1 },
      dictation: { geminiMinutes: 0, localMinutes: 0, audioTokens: 0, estCostUsd: null, unknownCostCount: 0, rows: 0 },
      replies: { geminiMinutes: 0, localMinutes: 3, audioTokens: 0, estCostUsd: 0, unknownCostCount: 0, rows: 1 }
    },
    pricingSource: 'https://example.test/pricing',
    hasAny: true
  }
  const dayRows = [{ day: '2026-12-16', mode: 'live', provider: 'gemini', model: 'm', minutes: 2, audioTokens: 100, estCostUsd: 0.5 }]

  beforeEach(() => {
    const empty = vi.fn().mockResolvedValue(ok([]))
    const api = {
      projects: vi.fn().mockResolvedValue(ok([])),
      summary,
      previousSummary: vi.fn().mockResolvedValue(ok(null)),
      timeseries: empty,
      tokenMix: empty,
      breakdown: empty,
      errorCategories: empty,
      topSessions: empty,
      calls: vi.fn().mockResolvedValue(ok({ rows: [], total: 0 })),
      frustration,
      budget: vi.fn().mockResolvedValue(failed),
      voiceSummary,
      voiceByDay
    }
    vi.stubGlobal('window', { refract: { usage: api } })
    useUsageStore.setState({ filters: { range: '7d' }, voice: null, voiceByDay: [], loaded: false })
    voiceSummary.mockReset().mockResolvedValue(ok(summaryValue))
    voiceByDay.mockReset().mockResolvedValue(ok(dayRows))
    summary.mockReset().mockResolvedValue(failed)
    frustration.mockReset().mockResolvedValue(failed)
  })

  it('loads the voice totals and by-day rows with the first load', async () => {
    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().voice).toEqual(summaryValue)
    expect(useUsageStore.getState().voiceByDay).toEqual(dayRows)
    expect(useUsageStore.getState().loaded).toBe(true)
  })

  it('sends only the date range, never the other filters', async () => {
    useUsageStore.setState({ filters: { range: 'custom', from: 10, to: 20, project: 'r-1', model: 'm', agentType: 'main' } })

    await useUsageStore.getState().refresh()

    expect(voiceSummary).toHaveBeenCalledWith({ range: 'custom', from: 10, to: 20 }, expect.any(Number))
    expect(voiceByDay).toHaveBeenCalledWith({ range: 'custom', from: 10, to: 20 }, expect.any(Number))
  })

  it('refetches voice when the range changes', async () => {
    await useUsageStore.getState().refresh()
    useUsageStore.getState().setFilters({ range: '30d' })
    await vi.waitFor(() => expect(voiceSummary).toHaveBeenLastCalledWith({ range: '30d' }, expect.any(Number)))
  })

  it('clears the voice figures when a voice query fails, so the section shows its error state, without raising the page banner', async () => {
    summary.mockResolvedValue(ok(null))
    frustration.mockResolvedValue(ok(null))
    await useUsageStore.getState().refresh()
    voiceSummary.mockResolvedValue(failed)
    voiceByDay.mockResolvedValue(failed)

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().voice).toBeNull()
    expect(useUsageStore.getState().voiceByDay).toEqual([])
    expect(useUsageStore.getState().error).toBeNull()
  })

  it('still raises the page banner when the summary fails, while the failed voice queries stay out of it', async () => {
    summary.mockResolvedValue(failed)
    voiceSummary.mockResolvedValue(failed)
    voiceByDay.mockResolvedValue(failed)

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().error).toBe('x')
    expect(useUsageStore.getState().voice).toBeNull()
    expect(useUsageStore.getState().voiceByDay).toEqual([])
  })

  it('shows the section error state when only the by-day query fails, rather than cards beside an empty table', async () => {
    voiceByDay.mockResolvedValue(failed)

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().voice).toBeNull()
    expect(useUsageStore.getState().voiceByDay).toEqual([])
  })

  it('shows the section error state when only the summary query fails, rather than a table without cards', async () => {
    voiceSummary.mockResolvedValue(failed)

    await useUsageStore.getState().refresh()

    expect(useUsageStore.getState().voice).toBeNull()
    expect(useUsageStore.getState().voiceByDay).toEqual([])
  })
})
