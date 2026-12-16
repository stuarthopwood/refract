// Usage view state (spec 060 S2-05): the filters (in memory only, #1850: they last until the app
// closes and are never written to disk), the saved Jokes preference, the results of every query for
// the current filters, and the ingest progress. Ingest itself runs from
// app launch; `open()` re-asks for a start (idempotent) and subscribes to progress, `close()`
// unsubscribes. One fetch per filter change, and one per progress event while an ingest runs (the
// host emits at most one a second).
import { create } from 'zustand'
import type {
  UsageProjectOption,
  UsageErrorCategoryRow,
  UsageBreakdownRow,
  UsageBudget,
  UsageCallRow,
  UsageCallSortKey,
  UsageFilters,
  UsageFrustration,
  UsageStatus,
  UsageSummary,
  UsageTimeBucket,
  UsageTokenMixRow,
  UsageTopSession,
  UsageVoiceRange,
  VoiceDayRow,
  VoiceSummary
} from '../../shared/ipc-usage'

export const DEFAULT_USAGE_FILTERS: UsageFilters = { range: '7d' }
export const CALLS_PAGE_SIZE = 25

export interface UsageCallsState {
  sort: { key: UsageCallSortKey; dir: 'asc' | 'desc' }
  pageIndex: number
  rows: UsageCallRow[]
  total: number
}

interface UsageState {
  filters: UsageFilters
  jokes: boolean
  prefsLoaded: boolean
  bucket: 'day' | 'hour'
  status: UsageStatus | null
  loaded: boolean
  /** True from a filter, bucket, sort or page change until its results land, so stale figures show a busy state. */
  refreshing: boolean
  error: string | null
  summary: UsageSummary | null
  /** The same totals for the interval just before the range; null when there is none (`all`, an open custom range) or it failed to load, so no trend shows. */
  previousSummary: UsageSummary | null
  timeseries: UsageTimeBucket[]
  tokenMix: UsageTokenMixRow[]
  byProject: UsageBreakdownRow[]
  byModel: UsageBreakdownRow[]
  byTool: UsageBreakdownRow[]
  byAgent: UsageBreakdownRow[]
  topSessions: UsageTopSession[]
  errorCategories: UsageErrorCategoryRow[]
  calls: UsageCallsState
  frustration: UsageFrustration | null
  budget: UsageBudget | null
  /** Voice totals and by-day rows for the date range only; the other filters never apply. */
  voice: VoiceSummary | null
  voiceByDay: VoiceDayRow[]
  /** Every named Project, and every model and reasoning level seen so far, so a chosen filter never empties its own picker. */
  options: { projects: UsageProjectOption[]; models: string[]; reasonings: string[] }
  loadPrefs(): Promise<void>
  open(): Promise<void>
  close(): void
  setFilters(patch: Partial<UsageFilters>): void
  setJokes(jokes: boolean): Promise<void>
  setBucket(bucket: 'day' | 'hour'): void
  setCallsSort(sort: UsageCallsState['sort']): void
  setCallsPage(pageIndex: number): void
  refresh(): Promise<void>
}

// `getTimezoneOffset()` is minutes WEST of UTC, the value `ipc-usage.ts` documents.
const tz = (): number => new Date().getTimezoneOffset()

let sequence = 0
let unsubscribe: (() => void) | null = null
let lastRunning = false

function mergeOptions(existing: string[], rows: UsageBreakdownRow[], extra: (string | null | undefined)[]): string[] {
  const set = new Set(existing)
  for (const row of rows) set.add(row.label)
  for (const value of extra) if (value) set.add(value)
  return [...set].sort((a, b) => a.localeCompare(b))
}

export const useUsageStore = create<UsageState>((set, get) => ({
  filters: DEFAULT_USAGE_FILTERS,
  jokes: true,
  prefsLoaded: false,
  bucket: 'day',
  status: null,
  loaded: false,
  refreshing: false,
  error: null,
  summary: null,
  previousSummary: null,
  timeseries: [],
  tokenMix: [],
  byProject: [],
  byModel: [],
  byTool: [],
  byAgent: [],
  topSessions: [],
  errorCategories: [],
  calls: { sort: { key: 'ts', dir: 'desc' }, pageIndex: 0, rows: [], total: 0 },
  frustration: null,
  budget: null,
  voice: null,
  voiceByDay: [],
  options: { projects: [], models: [], reasonings: [] },
  async loadPrefs() {
    if (get().prefsLoaded) return
    const [prefs, projects] = await Promise.all([window.refract.usage.getPrefs(), window.refract.usage.projects()])
    if (!prefs.ok) return
    // Only the Jokes preference is read back; a filter saved by an earlier version is ignored.
    set({
      jokes: prefs.value.jokes,
      prefsLoaded: true,
      options: { ...get().options, projects: projects.ok ? projects.value : get().options.projects }
    })
  },
  async open() {
    await get().loadPrefs()
    unsubscribe?.()
    lastRunning = false
    unsubscribe = window.refract.usage.onProgress((status) => {
      set({ status })
      const finished = lastRunning && !status.running
      lastRunning = status.running
      void get().refresh().then(() => {
        if (finished) void window.refract.usage.budget().then((r) => r.ok && set({ budget: r.value }))
      })
    })
    const started = await window.refract.usage.start()
    if (started.ok) {
      set({ status: started.value })
      lastRunning = started.value.running
    } else set({ error: started.error.message })
    await get().refresh()
  },
  close() {
    unsubscribe?.()
    unsubscribe = null
    sequence += 1
    set({ refreshing: false })
  },
  setFilters(patch) {
    const filters = { ...get().filters, ...patch }
    set({ filters, refreshing: true, calls: { ...get().calls, pageIndex: 0 } })
    void get().refresh()
  },
  async setJokes(jokes) {
    const previous = get().jokes
    set({ jokes })
    const result = await window.refract.usage.setPrefs({ jokes })
    if (result.ok) set({ jokes: result.value.jokes })
    else set({ jokes: previous })
  },
  setBucket(bucket) {
    set({ bucket, refreshing: true })
    void get().refresh()
  },
  setCallsSort(sort) {
    set({ refreshing: true, calls: { ...get().calls, sort, pageIndex: 0 } })
    void get().refresh()
  },
  setCallsPage(pageIndex) {
    set({ refreshing: true, calls: { ...get().calls, pageIndex } })
    void get().refresh()
  },
  async refresh() {
    sequence += 1
    const mine = sequence
    const { filters, bucket, calls } = get()
    const api = window.refract.usage
    const offset = tz()
    // Voice follows only the date range; sending the rest would let the host's filter parser reject an unrelated filter.
    const voiceRange: UsageVoiceRange = { range: filters.range, ...(filters.from !== undefined && { from: filters.from }), ...(filters.to !== undefined && { to: filters.to }) }
    const [summary, previous, timeseries, tokenMix, byProject, byModel, byTool, byAgent, errorCategories, top, callPage, frustration, voice, voiceByDay, budget, projectOptions] = await Promise.all([
      api.summary(filters, offset),
      api.previousSummary(filters, offset),
      api.timeseries(filters, bucket, offset),
      api.tokenMix(filters, offset),
      api.breakdown(filters, 'project', offset),
      api.breakdown(filters, 'model', offset),
      api.breakdown(filters, 'tool', offset),
      api.breakdown(filters, 'agent', offset),
      api.errorCategories(filters, offset),
      api.topSessions(filters, offset),
      api.calls(filters, calls.sort, { index: calls.pageIndex, size: CALLS_PAGE_SIZE }, offset),
      api.frustration(filters, offset),
      api.voiceSummary(voiceRange, offset),
      api.voiceByDay(voiceRange, offset),
      get().budget ? Promise.resolve(null) : api.budget(),
      api.projects()
    ])
    if (mine !== sequence) return
    const failure = [summary, previous, timeseries, tokenMix, byProject, byModel, byTool, byAgent, errorCategories, top, callPage, frustration].find((r) => !r.ok)
    const projects = byProject.ok ? byProject.value : []
    const models = byModel.ok ? byModel.value : []
    set((state) => ({
      loaded: true,
      refreshing: false,
      error: failure && !failure.ok ? failure.error.message : null,
      summary: summary.ok ? summary.value : state.summary,
      previousSummary: previous.ok ? previous.value : null,
      timeseries: timeseries.ok ? timeseries.value : state.timeseries,
      tokenMix: tokenMix.ok ? tokenMix.value : state.tokenMix,
      byProject: projects,
      byModel: models,
      byTool: byTool.ok ? byTool.value : state.byTool,
      byAgent: byAgent.ok ? byAgent.value : state.byAgent,
      errorCategories: errorCategories.ok ? errorCategories.value : state.errorCategories,
      topSessions: top.ok ? top.value : state.topSessions,
      calls: callPage.ok ? { ...state.calls, rows: callPage.value.rows, total: callPage.value.total } : state.calls,
      frustration: frustration.ok ? frustration.value : state.frustration,
      budget: budget && budget.ok ? budget.value : state.budget,
      options: {
        projects: projectOptions.ok ? projectOptions.value : state.options.projects,
        models: mergeOptions(state.options.models, models, [filters.model]),
        reasonings: mergeOptions(
          state.options.reasonings,
          [],
          [...models.map((row) => row.reasoning), filters.reasoning]
        )
      },
      // The Voice section reports its own failure, so a voice-only failure leaves the page banner alone; both queries must succeed or the section shows its error state.
      voice: voice.ok && voiceByDay.ok ? voice.value : null,
      voiceByDay: voice.ok && voiceByDay.ok ? voiceByDay.value : []
    }))
  }
}))
