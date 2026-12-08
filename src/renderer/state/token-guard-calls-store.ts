import { create } from 'zustand'
import { useChatScrollStore } from './scroll-store'
import type { TokenGuardAutoHandoff } from '../../shared/ipc'
import type { TokenGuardCalls } from '../../shared/tokenGuard'

// #1212: model calls in each Session's current Conversation (`token-guard:calls`), the pane
// banner's dismissal, and the Hand off flow's own busy/error state. Per Session, replaced when a
// new Conversation id arrives.
export interface CallsEntry {
  conversationId: string
  calls: number
  /** Call count at which the 500-call banner was dismissed (it returns 100 calls later). */
  bannerDismissedAt: number | null
}

interface CallsState {
  bySession: Record<string, CallsEntry>
  handingOff: Record<string, boolean>
  handoffError: Record<string, string | null>
  /** Polite status text for the Hand off flow (empty until one starts). */
  handoffNotice: Record<string, string>
  setCalls(payload: TokenGuardCalls): void
  /** Applies the backend's `token-guard:auto-handoff` phases (#2670). */
  applyAutoHandoff(payload: TokenGuardAutoHandoff): void
  dismissBanner(sessionId: string): void
  dismissHandoffError(sessionId: string): void
  /** Resolves true when the Hand off succeeded. */
  handOff(sessionId: string): Promise<boolean>
}

export const useTokenGuardCallsStore = create<CallsState>((set, get) => ({
  bySession: {},
  handingOff: {},
  handoffError: {},
  handoffNotice: {},
  setCalls: ({ sessionId, conversationId, calls }) =>
    set((s) => {
      const previous = s.bySession[sessionId]
      if (previous?.conversationId === conversationId && previous.calls === calls) return s
      const sameConversation = previous?.conversationId === conversationId
      return {
        bySession: {
          ...s.bySession,
          [sessionId]: { conversationId, calls, bannerDismissedAt: sameConversation ? previous.bannerDismissedAt : null }
        },
        // A failure belongs to the Conversation it happened in; a new one starts clean.
        handoffError: previous && !sameConversation ? { ...s.handoffError, [sessionId]: null } : s.handoffError
      }
    }),
  applyAutoHandoff: ({ sessionId, phase, reason }) =>
    set((s) => {
      if (phase === 'notified') return { handoffNotice: { ...s.handoffNotice, [sessionId]: 'Automatic handoff is due' } }
      if (phase === 'started') {
        return {
          handingOff: { ...s.handingOff, [sessionId]: true },
          handoffError: { ...s.handoffError, [sessionId]: null },
          handoffNotice: { ...s.handoffNotice, [sessionId]: 'Handing off…' }
        }
      }
      const failed = phase === 'failed'
      return {
        handingOff: { ...s.handingOff, [sessionId]: false },
        handoffError: { ...s.handoffError, [sessionId]: failed ? (reason ?? 'Hand off failed.') : null },
        handoffNotice: { ...s.handoffNotice, [sessionId]: failed ? '' : 'Handed off to a new conversation' }
      }
    }),
  dismissBanner: (sessionId) =>
    set((s) => {
      const entry = s.bySession[sessionId]
      if (!entry) return s
      return { bySession: { ...s.bySession, [sessionId]: { ...entry, bannerDismissedAt: entry.calls } } }
    }),
  dismissHandoffError: (sessionId) => set((s) => ({ handoffError: { ...s.handoffError, [sessionId]: null } })),
  handOff: async (sessionId) => {
    if (get().handingOff[sessionId]) return false
    set((s) => ({
      handingOff: { ...s.handingOff, [sessionId]: true },
      handoffError: { ...s.handoffError, [sessionId]: null },
      handoffNotice: { ...s.handoffNotice, [sessionId]: 'Handing off…' }
    }))
    // Blocks scroll recording across the whole in-flight window, like a manual new Conversation.
    useChatScrollStore.getState().setInFlight(sessionId, true)
    let failure: string | null = null
    try {
      const result = await window.refract.tokenGuard.handoff(sessionId)
      if (!result.ok) failure = result.error.message
      else if (!result.value.ok) failure = result.value.reason
      else useChatScrollStore.getState().clear(sessionId)
    } catch (err) {
      failure = err instanceof Error ? err.message : 'Hand off failed.'
    } finally {
      useChatScrollStore.getState().setInFlight(sessionId, false)
      set((s) => ({
        handingOff: { ...s.handingOff, [sessionId]: false },
        handoffError: { ...s.handoffError, [sessionId]: failure },
        handoffNotice: { ...s.handoffNotice, [sessionId]: failure === null ? 'Handed off to a new conversation' : '' }
      }))
    }
    return failure === null
  }
}))
