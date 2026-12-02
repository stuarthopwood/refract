import { create } from 'zustand'
import type { PullDefaultResult } from '../../shared/ipc-session-sync'
import { isWakeableStop } from '../../shared/idleStop'
import { useFileExplorerStore } from './file-explorer-store'
import { useGitChangesStore } from './git-changes-store'
import { useChatAreaAnnouncer } from '../features/chat/chatAreaAnnouncer'
import { notify, notifyPersistentError } from './notify'
import { useSessionsStore } from './sessions-store'
import {
  EMPTY_SYNC_ENTRY,
  buildMergePrompt,
  conflictNoticeText,
  entryAfterPull,
  entryAfterPullError,
  entryAfterStatus,
  pullAnnouncement,
  pullStartAnnouncement,
  type SyncEntry
} from './sync-logic'

export const SYNC_INTERVAL_MS = 5 * 60 * 1000

export type PullOutcome = PullDefaultResult | { status: 'error'; message: string }

interface SyncStoreState {
  bySession: Record<string, SyncEntry>
  /** Quiet-fetches and recounts; calls for one Session share the answer in flight. Failures keep the last figure. */
  refresh(sessionId: string): Promise<void>
  pull(sessionId: string): Promise<PullOutcome>
  /** Sends the agent a prompt to merge `origin/<default>`, then clears the conflict notice. */
  askAgentToMerge(sessionId: string): Promise<boolean>
  dismissNotice(sessionId: string): void
  /** Drops the entry of every Session no longer listed, so a deleted Session's count never lingers. */
  pruneSessions(listedIds: ReadonlySet<string>): void
}

const refreshInFlight = new Map<string, Promise<void>>()

/** One announcement per Pull, whichever of the two buttons ran it: the chat-area live region for a result, a persistent notice for a failure and for a conflict. */
function announceOutcome(sessionId: string, outcome: PullOutcome, store: SyncStoreState): void {
  if (outcome.status === 'error') {
    notifyPersistentError(`Pull failed. ${outcome.message}`, { id: `pull-failed:${sessionId}` })
    return
  }
  if (outcome.status === 'conflict') {
    notifyPersistentError(conflictNoticeText(outcome.files, outcome.defaultBranch), {
      id: `pull-conflict:${sessionId}`,
      action: { label: 'Ask the agent to merge', onClick: () => void store.askAgentToMerge(sessionId) },
      onDismiss: () => store.dismissNotice(sessionId)
    })
    return
  }
  const text = pullAnnouncement(outcome)
  if (text) useChatAreaAnnouncer.getState().announce(text)
}

export const useSyncStore = create<SyncStoreState>((set, get) => {
  const patch = (sessionId: string, update: (entry: SyncEntry) => SyncEntry) =>
    set((state) => ({ bySession: { ...state.bySession, [sessionId]: update(state.bySession[sessionId] ?? EMPTY_SYNC_ENTRY) } }))

  return {
    bySession: {},

    refresh(sessionId) {
      const running = refreshInFlight.get(sessionId)
      if (running) return running
      const pass = (async () => {
        try {
          const result = await window.refract.sessions.syncStatus(sessionId)
          if (result.ok) patch(sessionId, (entry) => entryAfterStatus(entry, result.value))
        } catch {
          // A count that cannot run shows nothing new; the next trigger retries.
        } finally {
          refreshInFlight.delete(sessionId)
        }
      })()
      refreshInFlight.set(sessionId, pass)
      return pass
    },

    async pull(sessionId) {
      if (get().bySession[sessionId]?.pulling) return { status: 'error', message: 'A pull is already running' }
      useChatAreaAnnouncer.getState().announce(pullStartAnnouncement(get().bySession[sessionId]?.defaultBranch ?? null))
      patch(sessionId, (entry) => ({ ...entry, pulling: true, error: null, conflict: null }))
      let outcome: PullOutcome
      try {
        const result = await window.refract.sessions.pullDefault(sessionId)
        outcome = result.ok ? result.value : { status: 'error', message: result.error.message }
      } catch {
        outcome = { status: 'error', message: 'The pull failed' }
      }
      patch(sessionId, (entry) => (outcome.status === 'error' ? entryAfterPullError(entry, outcome.message) : entryAfterPull(entry, outcome)))
      if (outcome.status === 'merged') {
        void useGitChangesStore.getState().load(sessionId)
        useFileExplorerStore.getState().refreshGitStatus(sessionId)
      }
      announceOutcome(sessionId, outcome, get())
      return outcome
    },

    async askAgentToMerge(sessionId) {
      const conflict = get().bySession[sessionId]?.conflict
      if (!conflict) return false
      const session = useSessionsStore.getState().sessions.find((candidate) => candidate.id === sessionId)
      if (session?.status === 'stopped' && isWakeableStop(session.stopReason)) {
        if (!(await useSessionsStore.getState().open(sessionId, true))) {
          notifyPersistentError('Could not start the agent for this Session.')
          return false
        }
      }
      try {
        const sent = await window.refract.chat.send(sessionId, buildMergePrompt(conflict.defaultBranch, conflict.files))
        if (!sent.ok) {
          notify(sent.error, sessionId)
          return false
        }
      } catch {
        notifyPersistentError('Could not send this to the agent.')
        return false
      }
      patch(sessionId, (entry) => ({ ...entry, conflict: null }))
      useChatAreaAnnouncer.getState().announce(`Asked the agent to merge origin/${conflict.defaultBranch}`)
      return true
    },

    dismissNotice(sessionId) {
      patch(sessionId, (entry) => ({ ...entry, conflict: null, error: null }))
    },

    pruneSessions(listedIds) {
      set((state) => {
        const kept = Object.entries(state.bySession).filter(([sessionId]) => listedIds.has(sessionId))
        if (kept.length === Object.keys(state.bySession).length) return state
        return { bySession: Object.fromEntries(kept) }
      })
    }
  }
})

// Holders are the visible Pull buttons of a Session, so the count, the timer and the focus listener run only while one shows.
const holders = new Map<string, number>()
const timers = new Map<string, number>()

const refreshHeld = () => {
  for (const sessionId of holders.keys()) void useSyncStore.getState().refresh(sessionId)
}

/** FR-319 triggers: refresh now (Session shown or panel opened), on window focus, and every 5 minutes while the window is visible. Returns the release. */
export function acquireSyncTriggers(sessionId: string): () => void {
  if (holders.size === 0) window.addEventListener('focus', refreshHeld)
  holders.set(sessionId, (holders.get(sessionId) ?? 0) + 1)
  if (!timers.has(sessionId)) {
    timers.set(
      sessionId,
      window.setInterval(() => {
        if (document.visibilityState === 'visible') void useSyncStore.getState().refresh(sessionId)
      }, SYNC_INTERVAL_MS)
    )
  }
  void useSyncStore.getState().refresh(sessionId)

  let released = false
  return () => {
    if (released) return
    released = true
    const remaining = (holders.get(sessionId) ?? 1) - 1
    if (remaining > 0) {
      holders.set(sessionId, remaining)
      return
    }
    holders.delete(sessionId)
    window.clearInterval(timers.get(sessionId))
    timers.delete(sessionId)
    if (holders.size === 0) window.removeEventListener('focus', refreshHeld)
  }
}
