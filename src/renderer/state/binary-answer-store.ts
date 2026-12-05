import { create } from 'zustand'

/** What the developer picked on a `BinaryAskRow`. */
export type BinaryChoice = 'yes' | 'no'

interface BinaryAnswerState {
  /** Answers by Session id, then by the id of the transcript item that asked. Renderer-only: an app restart asks again (FR-603). */
  bySession: Record<string, Record<string, BinaryChoice>>
  /** Records the first answer and returns true; a row already answered keeps its answer and this returns false. */
  answer(sessionId: string, itemId: string, choice: BinaryChoice): boolean
  /** Drops the answers of every Session not in `keepIds`; returns the same state object when nothing goes. */
  pruneSessions(keepIds: ReadonlySet<string>): void
}

export const useBinaryAnswerStore = create<BinaryAnswerState>((set, get) => ({
  bySession: {},
  answer: (sessionId, itemId, choice) => {
    const current = get().bySession[sessionId]
    if (current?.[itemId] !== undefined) return false
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, [itemId]: choice } } })
    return true
  },
  pruneSessions: (keepIds) => {
    const entries = Object.entries(get().bySession)
    const kept = entries.filter(([sessionId]) => keepIds.has(sessionId))
    if (kept.length === entries.length) return
    set({ bySession: Object.fromEntries(kept) })
  }
}))
