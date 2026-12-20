// "28s", "1m 14s", "2h 3m" (T076, FR-046). Split out of `Transcript.tsx` (issue #563) so the
// Subagent chain row and Stage group row (`SubagentChainRow.tsx`) can use the exact same
// formatting without importing back from `Transcript.tsx` (which imports them to render),
// avoiding a circular import the same way `toolStatus.tsx` was split out of `ToolRow.tsx` for.
// Exported for spec 004's Turn time chip too, which must match this exact formatting.
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

/** The narrow-row form (#3012): whole minutes only for 1m to under an hour, whole hours only from an hour, since "99h 59m" is about as wide as "59m 59s"; shorter spans keep `formatElapsed`'s form. */
export function formatElapsedCompact(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  if (totalSeconds >= 3600) return `${Math.floor(totalSeconds / 3600)}h`
  return totalSeconds >= 60 ? `${Math.floor(totalSeconds / 60)}m` : formatElapsed(ms)
}

/** The wide-row form (#3012): `formatElapsed`, except that from 10 hours the minutes go, since "123h 39m" left the title 62.9% of a 420 px row (R2 needs 65%). */
export function formatElapsedWide(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  return totalSeconds >= 36_000 ? formatElapsedCompact(ms) : formatElapsed(ms)
}
