// The latest Session cleanup run (#476, FR-275), for the Settings "Last cleanup" line. Main keeps the
// record; this is the renderer's copy, loaded once and replaced by each `sessions:cleanup-summary`.
import { create } from 'zustand'
import type { CleanupSummary } from '../../shared/session-cleanup'

interface SessionCleanupStore {
  last: CleanupSummary | null
  /** False until the first load settles, so the line does not claim "none yet" before main answered. */
  loaded: boolean
  load(): Promise<void>
  setLast(summary: CleanupSummary): void
}

/** The record crosses the bridge as untyped JSON; a malformed one is dropped rather than rendered, since the line reads its fields unguarded. */
export function isCleanupSummary(value: unknown): value is CleanupSummary {
  if (typeof value !== 'object' || value === null) return false
  const summary = value as Record<string, unknown>
  return (
    typeof summary.finishedAt === 'string' &&
    (summary.trigger === 'schedule' || summary.trigger === 'manual') &&
    typeof summary.archived === 'number' &&
    typeof summary.deleted === 'number' &&
    typeof summary.readyToDelete === 'number' &&
    (summary.freedBytes === null || typeof summary.freedBytes === 'number') &&
    Array.isArray(summary.skipped) &&
    Array.isArray(summary.failed)
  )
}

export const useSessionCleanupStore = create<SessionCleanupStore>((set) => ({
  last: null,
  loaded: false,
  load: async () => {
    const result = await window.refract.sessions.cleanupLast()
    if (!result.ok) return
    const value: unknown = result.value
    // A summary event that arrived while this was in flight is newer than the stored one.
    set((state) => ({ last: state.last ?? (isCleanupSummary(value) ? value : null), loaded: true }))
  },
  setLast: (summary) => set({ last: summary, loaded: true })
}))
