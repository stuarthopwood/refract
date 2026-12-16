# Contract: `usage.voice*` IPC

Registered in `src-tauri/src/ipc/usage.rs` beside the existing usage commands; types in `src/shared/ipc-usage.ts`. Voice takes only the date range from the page's existing `UsageFilters`: `range`, `from` and `to` (spec D12, verified against `parse_filters` and `Filters`); it ignores `project`, `model`, `reasoning`, `agentType`, `sessionDir` and `sessionFile`. Day grouping is the local day by `QueryCtx` offset (spec D9).

- `usage.voiceSummary(range)` returns `VoiceSummary`:
  `{ modes: { live, dictation, replies: VoiceModeTotals } , pricingSource: string, hasAny: boolean }`
  where `VoiceModeTotals = { geminiMinutes, localMinutes, audioTokens, estCostUsd: number | null, unknownCostCount: number, rows: number }`.
  `estCostUsd` sums known rows; `unknownCostCount > 0` means the total is "Est. $X + unknown".
- `usage.voiceByDay(range)` returns `VoiceDayRow[]`:
  `{ day: string /* local YYYY-MM-DD */, mode, provider, model, minutes, audioTokens, estCostUsd: number | null }`, sorted by day.
- Errors follow the existing usage error shape. No command accepts or returns audio, transcript, voice ID or key.
- The renderer store (`usage-store.ts`) holds both results and refetches on range change. Formatting only: `formatMinutes`, cost labels.
- Renderer behaviour: a used local-only mode card shows no caption. If either `usage.voiceSummary` or `usage.voiceByDay` fails, the Voice section shows "Voice usage could not be loaded." and the page-level banner is not raised.
