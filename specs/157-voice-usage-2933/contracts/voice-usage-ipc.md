# Contract: `usage.voice*` IPC

Registered in `src-tauri/src/ipc/usage.rs` beside the existing usage commands; types in `src/shared/ipc-usage.ts`. Voice takes only the date range (`from`, `to`) from the page's existing filters; it ignores agent model, project and reasoning filters. [INFERENCE: reuse the existing range parsing in `parse_filters`; confirm the exact field names in T-tasks.]

- `usage.voiceSummary(range)` returns `VoiceSummary`:
  `{ modes: { live, dictation, replies: VoiceModeTotals } , pricingSource: string, hasAny: boolean }`
  where `VoiceModeTotals = { geminiMinutes, localMinutes, audioTokens, estCostUsd: number | null, unknownCostCount: number, rows: number }`.
  `estCostUsd` sums known rows; `unknownCostCount > 0` means the total is "est. $X + unknown".
- `usage.voiceByDay(range)` returns `VoiceDayRow[]`:
  `{ day: string /* local YYYY-MM-DD */, mode, provider, model, minutes, audioTokens, estCostUsd: number | null }`, sorted by day.
- Errors follow the existing usage error shape. No command accepts or returns audio, transcript, voice ID or key.
- The renderer store (`usage-store.ts`) holds both results and refetches on range change. Formatting only: `formatMinutes`, cost labels.
