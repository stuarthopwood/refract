# Contract 060: `usage.*` IPC

Types live in `src/shared/ipc-usage.ts` (not `ipc.ts`). All handlers return `Result<T>` like the other channels. Every result is aggregate or labelled metadata; none carries prompt prose.

```ts
export type UsageRange = 'today' | '7d' | '14d' | '30d' | 'mtd' | 'ytd' | 'all' | 'custom'
export interface UsageFilters {
  range: UsageRange
  from?: number // ms, custom only
  to?: number
  project?: string | null // stable Project id (UsageBreakdownRow.id), not a display name
  model?: string | null
  reasoning?: string | null
 agentType?: 'main' | 'subagent' | null
 sessionDir?: string | null // Session usage panel: every conversation file at or below this directory
 sessionFile?: string | null // Session usage panel: one conversation file (#1743)
}
export interface UsageStatus { running: boolean; sessionsSeen: number; sessionsDone: number; sessionsDir: string; found: boolean; scanCompleted: boolean }
```

| Channel | Args | Result |
| --- | --- | --- |
| `usage.start` | none | `UsageStatus`; ingest already runs from app launch (#1655), so this queues an incremental scan, which also retries a failed launch start; idempotent |
| `usage.status` | none | `UsageStatus` |
| `usage.summary` | `filters` | spend USD, credits, calls, total tokens, cache hit rate, avg context per call, tool calls, tool calls with a result (`toolResolved`), tool error rate (errors over `toolResolved`; a call still running is in neither), Refract's own tools (`refractResolved`, `refractErrors`, `refractRepaired`: tools whose name starts `refract_`, same filters), active days, sessions (distinct session files), month-to-date USD and month active days (month fields ignore the date range) |
| `usage.previousSummary` | `filters` | the `usage.summary` result for the previous interval of equal length, or `null` when `range` is `all` or a custom range has no `from` and `to` (issue #2037) | 
| `usage.timeseries` | `filters, bucket: 'day'\|'hour', tzOffsetMinutes` | `{ bucketStart, byModel: {model, usd, credits, tokens}[] }[]` |
| `usage.tokenMix` | `filters` | `{ type: 'input'\|'cacheWrite'\|'cacheRead'\|'output', tokens, usd, costShare }[]` |
| `usage.breakdown` | `filters, by: 'project'\|'model'\|'tool'\|'agent'` | rows: `id` (Project rows only: the stable Project id the `project` filter takes) and label (a Project's current name; reasoning too for model), calls, tokens, usd, credits; tools add errors, resolved (calls with a result, the error-rate denominator), repaired (calls a `refract_*` result flagged as auto-repaired; 0 for any other tool), result chars, cost share (0 to 1, a fraction of the window's tool spend; absent when no tool call was priced); `agent` rows are Main, Sub-agents and Advisor from `agentType` (ids `main`, `subagent`, `advisor`), each with calls, tokens, usd and credits (issue #2036) |
| `usage.errorCategories` | `filters` | rows `{category, count}` for failed tool calls in the window, most frequent first; `category` is `policy`, `edit_rejected`, `invalid_input`, `not_found`, `timeout`, `aborted`, `other` or `unknown` (an error recorded before categories existed). Reads `tool_calls` (the rollups carry no category), so the model, reasoning, Session and agent filters all apply. |
| `usage.topSessions` | `filters` | ten rows: sessionId, label, project, usd, credits, calls, `conversationKnown` |
| `usage.calls` | `filters, sort: {key, dir}, page: {index, size<=100}` | `{ rows, total }`; `key` from an allowlist |
| `usage.frustration` | `filters` | `{ yelling, profanity, blame, messages, daily: {day, mood}[] }` |
| `usage.budget` | none | `{ copilot: {percentUsed, creditsUsed, entitlement, remaining, resetsAt, burnPerDay, capDate} \| null, providers: {provider, label, used, limit, unit, resetsAt}[], unavailable?: string }` |
| `usage.getPrefs` | none | `{ jokes: boolean, filters: UsageFilters, sessionScope: 'session' \| 'conversation' \| 'main', sessionRange: 'all' \| 'today' }` |
| `usage.setPrefs` | `{ jokes?, filters?, sessionScope?, sessionRange? }` | the new prefs; `sessionScope` / `sessionRange` outside the allowlist is `invalid-argument` |

Event `usage.progress` (`UsageStatus`) is emitted at most once a second while an ingest runs, and once when it ends.

The repaired flag comes from a `refract-repaired:` content part on a successful `refract_*` result (the router adds it, ingest reads it; spec FR-022, FR-025). An error result never carries the part and is never flagged, since omp collapses an error result to its text. A misspelt `refract_*` tool name is answered by omp (`Tool <name> not found`) and never reaches the host, so no unknown-name repair exists.

Errors: `invalid-argument` (bad sort key, page size, range), `usage-db-unavailable` (open or rebuild failed; the view shows the reason). A filter value that matches nothing returns empty rows, not an error.

Internal, not a channel: the worker's nudge (a Session's file path from the registry, never from the renderer) and the relabel step run on `usage.start`.
