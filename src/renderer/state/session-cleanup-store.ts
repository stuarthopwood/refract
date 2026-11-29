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

export const useSessionCleanupStore = create<SessionCleanupStore>((set) => ({
  last: null,
  loaded: false,
  load: async () => {
    const result = await window.refract.sessions.cleanupLast()
    // A summary event that arrived while this was in flight is newer than the stored one.
    if (result.ok) set((state) => ({ last: state.last ?? result.value, loaded: true }))
  },
  setLast: (summary) => set({ last: summary, loaded: true })
}))
