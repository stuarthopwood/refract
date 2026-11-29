import { create } from 'zustand'

// A store, not a hook, because closeChatPane.ts is a plain function. Clear-then-set-then-autoclear
// stops stale re-reads and swallowed identical announcements (#621).

interface ChatAreaAnnouncerState {
  text: string
  /** Announcements made in the same tick are joined in order, not replaced, so none is dropped. */
  announce(text: string): void
}

const CLEAR_AFTER_MS = 6000

export const useChatAreaAnnouncer = create<ChatAreaAnnouncerState>((set) => {
  let clearTimer: number | undefined
  let pendingTimer: number | undefined
  let queued: string[] = []
  return {
    text: '',
    announce: (next) => {
      clearTimeout(clearTimer)
      clearTimeout(pendingTimer)
      set({ text: '' })
      if (!queued.includes(next)) queued.push(next)
      pendingTimer = setTimeout(() => {
        const joined = queued.join('. ')
        queued = []
        set({ text: joined })
        clearTimer = setTimeout(() => set({ text: '' }), CLEAR_AFTER_MS)
      }, 0)
    }
  }
})
