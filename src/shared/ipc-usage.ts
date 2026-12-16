import type { Result } from './ipc'

export const IPC_USAGE_REQUESTS = {
  USAGE_START: 'usage.start',
  USAGE_STATUS: 'usage.status',
  USAGE_SUMMARY: 'usage.summary',
  USAGE_PREVIOUS_SUMMARY: 'usage.previousSummary',
  USAGE_TIMESERIES: 'usage.timeseries',
  USAGE_TOKEN_MIX: 'usage.tokenMix',
  USAGE_BREAKDOWN: 'usage.breakdown',
  USAGE_TOP_SESSIONS: 'usage.topSessions',
  USAGE_ERROR_CATEGORIES: 'usage.errorCategories',
  USAGE_CALLS: 'usage.calls',
  USAGE_FRUSTRATION: 'usage.frustration',
  USAGE_BUDGET: 'usage.budget',
  USAGE_VOICE_SUMMARY: 'usage.voiceSummary',
  USAGE_VOICE_BY_DAY: 'usage.voiceByDay',
  USAGE_PROJECTS: 'usage.projects',
  USAGE_GET_PREFS: 'usage.getPrefs',
  USAGE_SET_PREFS: 'usage.setPrefs'
} as const

export const IPC_USAGE_EVENTS = {
  USAGE_PROGRESS: 'usage:progress'
} as const

export type UsageRange = 'today' | '7d' | '14d' | '30d' | 'mtd' | 'ytd' | 'all' | 'custom'

/** The Session usage panel's scope toggle: the Session directory, the focused Conversation with its subagents and advisors, or that Conversation's main agent alone. */
export type UsageSessionScope = 'session' | 'conversation' | 'main'
/** The Session usage panel's range toggle. */
export type UsageSessionRange = 'all' | 'today'

export interface UsageFilters {
  range: UsageRange
  /** Milliseconds since the epoch; `custom` only. */
  from?: number
  to?: number
  /** A stable Project id (`UsageBreakdownRow.id`), not a display name. */
  project?: string | null
  model?: string | null
  reasoning?: string | null
  agentType?: 'main' | 'subagent' | 'advisor' | null
  /** A Refract Session directory; counts every conversation file at or below it. */
  sessionDir?: string | null
  /** One conversation file (a stored `session_file`); counts it and its sibling subagent/advisor folder. */
  sessionFile?: string | null
}

/** The part of the page's filters that voice usage follows. */
export type UsageVoiceRange = Pick<UsageFilters, 'range' | 'from' | 'to'>

export type VoiceMode = 'live' | 'dictation' | 'replies'
export type VoiceProvider = 'gemini' | 'local'

export interface VoiceModeTotals {
  geminiMinutes: number
  localMinutes: number
  audioTokens: number
  /** Sum of the rows with a known cost; `null` when no row has one. */
  estCostUsd: number | null
  /** Rows whose cost is unknown; above zero the total reads "Est. $X + unknown". */
  unknownCostCount: number
  rows: number
}

export interface VoiceSummary {
  modes: Record<VoiceMode, VoiceModeTotals>
  pricingSource: string
  hasAny: boolean
}

export interface VoiceDayRow {
  /** Local day, `YYYY-MM-DD`. */
  day: string
  mode: VoiceMode
  provider: VoiceProvider
  model: string
  minutes: number
  audioTokens: number
  /** `null` is an unknown cost, never zero. */
  estCostUsd: number | null
}

export interface UsageStatus {
  running: boolean
  sessionsSeen: number
  sessionsDone: number
  sessionsDir: string
  found: boolean
  /** False until the first scan has finished (or the database or ingest worker proved unavailable). */
  scanCompleted: boolean
}

export interface UsageSummary {
  spendUsd: number
  credits: number
  calls: number
  totalTokens: number
  cacheHitRate: number
  avgContextPerCall: number
  toolCalls: number
  /** Tool calls whose result arrived: the denominator of `toolErrorRate`. */
  toolResolved: number
  toolErrorRate: number
  /** Refract's own tools (`refract_*`), same filters: calls whose result arrived. */
  refractResolved: number
  refractErrors: number
  /** Refract calls whose arguments were repaired before running (#2053). */
  refractRepaired: number
  /** Local days with a call in the filtered window. */
  activeDays: number
  /** Distinct session files with a call in the filtered window. */
  sessions: number
  /** Spend since the start of the local month; ignores the date range, honours the other filters. */
  monthToDateUsd: number
  monthActiveDays: number
}

export interface UsageTimeBucket {
  bucketStart: number
  byModel: { model: string; usd: number; credits: number; tokens: number }[]
}

export interface UsageTokenMixRow {
  type: 'input' | 'cacheWrite' | 'cacheRead' | 'output'
  tokens: number
  usd: number
  costShare: number
}

export type UsageBreakdownBy = 'project' | 'model' | 'tool' | 'agent'

export interface UsageBreakdownRow {
  /** Project rows: the stable Project id, the value of `UsageFilters.project`. Agent rows: the `agentType` value, the value of `UsageFilters.agentType`. */
  id?: string
  /** Project rows carry the Project's current name, not its id. */
  label: string
  /** Model rows only. */
  reasoning?: string
  calls: number
  tokens: number
  usd: number
  credits: number
  /** Tool rows only. */
  errors?: number
  /** Tool rows only: calls whose result arrived (the error-rate denominator). */
  resolved?: number
  /** Tool rows only: Refract calls whose arguments were repaired before running. */
  repaired?: number
  resultChars?: number
  /** Share of the window's tool spend (0 to 1); absent when no tool call was priced. */
  costShare?: number
}

export interface UsageTopSession {
  sessionId: string
  label: string
  project: string
  usd: number
  credits: number
  calls: number
  conversationKnown: boolean
}

export type UsageErrorCategory =
  | 'policy' | 'edit_rejected' | 'invalid_input' | 'not_found' | 'timeout' | 'aborted' | 'other' | 'unknown'

export interface UsageErrorCategoryRow {
  category: UsageErrorCategory
  count: number
}

export type UsageCallSortKey =
  | 'ts' | 'model' | 'project' | 'tokens' | 'usd' | 'credits' | 'input' | 'output'
  | 'cacheRead' | 'duration' | 'ttft'

export interface UsageCallRow {
  ts: number
  sessionId: string
  model: string
  reasoning: string
  project: string
  agentType: string
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
  usd: number
  credits: number | null
  durationMs: number | null
  ttftMs: number | null
  stopReason: string | null
}

export interface UsageFrustration {
  yelling: number
  profanity: number
  blame: number
  messages: number
  daily: { day: string; mood: number }[]
}

export interface UsageBudget {
  copilot: {
    percentUsed: number
    creditsUsed: number | null
    entitlement: number | null
    remaining: number | null
    resetsAt: number
    burnPerDay: number | null
    capDate: number | null
  } | null
  providers: { provider: string; label: string; used: number; limit: number | null; unit: string; resetsAt: number | null }[]
  unavailable?: string
}

export interface UsagePrefs {
  jokes: boolean
  filters: UsageFilters
  sessionScope: UsageSessionScope
  sessionRange: UsageSessionRange
}

/** A Project the filter can pick: the id is sent, the name shown; `removed` is a Project no longer registered. */
export interface UsageProjectOption {
  id: string
  name: string
  removed: boolean
}

/**
 * Every query channel takes it as an optional last argument (absent or null means UTC); `today` and
 * day buckets are wrong without it.
 */
export interface UsageApi {
  /** The app already starts ingest at launch; this is idempotent and only retries a failed start. */
  start(): Promise<Result<UsageStatus>>
  status(): Promise<Result<UsageStatus>>
  summary(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageSummary>>
  /** The summary for the interval of equal length just before the range; `null` for `all` and a custom range open at either end. */
  previousSummary(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageSummary | null>>
  timeseries(
    filters: UsageFilters,
    bucket: 'day' | 'hour',
    tzOffsetMinutes?: number
  ): Promise<Result<UsageTimeBucket[]>>
  tokenMix(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageTokenMixRow[]>>
  breakdown(
    filters: UsageFilters,
    by: UsageBreakdownBy,
    tzOffsetMinutes?: number
  ): Promise<Result<UsageBreakdownRow[]>>
  topSessions(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageTopSession[]>>
  errorCategories(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageErrorCategoryRow[]>>
  /** `page.size` is 1 to 100; `sort.key` must be a `UsageCallSortKey`. */
  calls(
    filters: UsageFilters,
    sort: { key: UsageCallSortKey; dir: 'asc' | 'desc' },
    page: { index: number; size: number },
    tzOffsetMinutes?: number
  ): Promise<Result<{ rows: UsageCallRow[]; total: number }>>
  frustration(filters: UsageFilters, tzOffsetMinutes?: number): Promise<Result<UsageFrustration>>
  /** Voice follows only the date range (`range`, `from`, `to`); the host ignores every other filter. */
  voiceSummary(range: UsageVoiceRange, tzOffsetMinutes?: number): Promise<Result<VoiceSummary>>
  voiceByDay(range: UsageVoiceRange, tzOffsetMinutes?: number): Promise<Result<VoiceDayRow[]>>
  budget(): Promise<Result<UsageBudget>>
  /** Every named Project, so a chosen filter resolves to a name outside the current range. */
  projects(): Promise<Result<UsageProjectOption[]>>
  getPrefs(): Promise<Result<UsagePrefs>>
  setPrefs(patch: {
    jokes?: boolean
    filters?: UsageFilters
    sessionScope?: UsageSessionScope
    sessionRange?: UsageSessionRange
  }): Promise<Result<UsagePrefs>>
  onProgress(handler: (status: UsageStatus) => void): () => void
}

declare module './ipc' {
  interface RefractApi {
    usage: UsageApi
  }
}
