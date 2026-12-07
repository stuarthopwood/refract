import { create } from 'zustand'
import type { Result, SessionSnapshot, SessionStatusEvent, SessionSummary } from '../../shared/ipc'
import type { Session } from '../../shared/model'
import type { SessionActivity } from '../../shared/activity'
import { notify } from './notify'
import { useDocumentTabsStore } from './document-tabs-store'
import { useChecklistDraftsStore } from './checklist-drafts'
import { useChecklistStore } from './checklist-store'
import { useSplitStore } from './split-store'
import { useTerminalStore } from './terminal-store'
import { useGitChangesStore } from './git-changes-store'
import { useSideChatStore } from './side-chat-store'
import { useSessionListStore } from './session-list-store'
import { useSyncStore } from './sync-store'
import { useBinaryAnswerStore } from './binary-answer-store'

interface SessionsState {
  sessions: SessionSummary[]
  /**
   * Opens in flight per Session: a count, not a set, because a passive and a forced open of one id
   * overlap and the first to settle must not clear the other (read it with `isOpening`).
   */
  openingCounts: Record<string, number>
  /**
   * Issue #1205: Sessions with a forced `open(id, true)` in flight -- the only open that starts an
   * agent, so the only one the "Starting agent" notice may cover.
   */
  startingIds: Set<string>
  startSeq: Record<string, number>
  creatingRepositoryIds: Set<string>
  /** Sessions whose removal runs in the background; their rows show Deleting… and take no actions. */
  deletingIds: ReadonlySet<string>
  /** Failure Details dialog target (the toast's Details button); null when closed. `reconfirm` asks again as a Delete, not a Retry. */
  deleteDetails: { id: string; message: string; reconfirm?: true } | null
  setSessions(sessions: SessionSummary[]): void
  applyStatus(event: SessionStatusEvent): void
  /** #526: patches only this row's `activity` from `session:activity`; never refetches the list. */
  applyActivity(sessionId: string, activity: SessionActivity | null): void
  refresh(): Promise<void>
  /**
   * Omitted (every passive path: the pane's own mount-time open) never starts it: a stopped Session
   * opens history-only.
   */
  open(id: string, userAction?: boolean): Promise<SessionSnapshot | null>
  create(repositoryId: string, baseBranch: string): Promise<Result<Session>>
  /** True when the rename was saved; a refusal (for example an invalid Personal Agent name) is toasted and returns false. */
  rename(id: string, name: string): Promise<boolean>
  /** `includeChildren` archives the live subtree too (#1862); omitted, only this Session is archived. */
  archive(id: string, includeChildren?: boolean): Promise<boolean>
  restore(id: string): Promise<boolean>
  stopAgent(id: string): Promise<boolean>
  setHidden(id: string, hidden: boolean): Promise<boolean>
  /** Marks a delete whose IPC is in flight; survives a refresh until `confirmDeleting` or `clearDeleting`. */
  markDeleting(id: string): void
  /** The delete IPC was accepted: the backend now owns the mark, so a refresh may take over. */
  confirmDeleting(id: string): void
  clearDeleting(id: string): void
  openDeleteDetails(id: string, message: string, reconfirm?: boolean): void
  closeDeleteDetails(): void
}

const openPromises = new Map<string, Promise<SessionSnapshot | null>>()

/** True while any open (passive or forced) of this Session is in flight. */
export function isOpening(state: Pick<SessionsState, 'openingCounts'>, id: string): boolean {
  return (state.openingCounts[id] ?? 0) > 0
}

function addOpening(counts: Record<string, number>, id: string, delta: 1 | -1): Record<string, number> {
  const next = { ...counts }
  const value = (next[id] ?? 0) + delta
  if (value > 0) next[id] = value
  else delete next[id]
  return next
}

// Bumped on every local mark/clear so a `refresh()` whose `deleting()` snapshot predates one cannot undo it.
let deletingEpoch = 0
// Marked locally with the delete IPC still in flight: the backend may not report them yet, so a refresh keeps them.
const pendingDeleteIds = new Set<string>()

/** Parents that still have a live (non-archived) child: the only ones whose collapse is worth keeping. */
export function liveParentIds(sessions: readonly SessionSummary[]): Set<string> {
  const ids = new Set<string>()
  for (const session of sessions) {
    if (!session.archivedAt && session.parentSessionId) ids.add(session.parentSessionId)
  }
  return ids
}

export const useSessionsStore = create<SessionsState>((set, get) => ({
  sessions: [],
  openingCounts: {},
  startingIds: new Set(),
  startSeq: {},
  creatingRepositoryIds: new Set(),
  deletingIds: new Set(),
  deleteDetails: null,
  setSessions: (sessions) => set({ sessions }),
  applyActivity: (sessionId, activity) => {
    if (!get().sessions.some((session) => session.id === sessionId)) return
    set({ sessions: get().sessions.map((session) => (session.id === sessionId ? { ...session, activity } : session)) })
  },
  applyStatus: (event) =>
    set({
      sessions: get().sessions.map((session) =>
        session.id === event.sessionId
          ? {
              ...session,
              status: event.status,
              stopReason: event.stopReason,
              terminatedUnexpectedly:
                event.terminatedUnexpectedly !== undefined
                  ? event.terminatedUnexpectedly
                  : event.status === 'stopped'
                    ? (session.terminatedUnexpectedly ?? false)
                    : false,
              startProgress: event.startProgress,
              unread: event.unread,
              pause: event.pause,
              collabHostAvailable: event.collabHostAvailable,
              launchedMode: event.launchedMode,
              pendingMode: event.pendingMode,
              workingMode: event.workingMode,
              directorTree: event.directorTree,
              workingModePending: event.workingModePending ?? null
            }
          : session
      )
    }),
  refresh: async () => {
    const epoch = deletingEpoch
    const [result, deleting] = await Promise.all([window.refract.sessions.list(), window.refract.sessions.deleting()])
    if (result.ok) {
      set({ sessions: result.value })
      // The in-flight ids come from the backend so a reload restores the Deleting… rows, plus locally
      // pending ones the backend hasn't marked yet; a local clear made while this was in flight wins.
      if (deleting.ok && epoch === deletingEpoch) set({ deletingIds: new Set([...deleting.value, ...pendingDeleteIds]) })
      // a session only ever leaves this list via `sessions.delete` (archiving keeps it listed);
      // prune any pane still pointing at an id that is now gone.
      const listedIds = new Set(result.value.map((session) => session.id))
      useSplitStore.getState().pruneDeleted(listedIds)
      // Delete is the only way out of the list, so this is the delete-not-archive drop of a Session's document tabs (#2075).
      useDocumentTabsStore.getState().pruneSessions(listedIds)
      useChecklistStore.getState().pruneSessions(listedIds)
      useChecklistDraftsStore.getState().pruneSessions(listedIds)
      useTerminalStore.getState().pruneSessions(listedIds)
      useSessionListStore.getState().pruneParents(liveParentIds(result.value))
      useSessionListStore.getState().pruneConversationLists(listedIds)
      useSyncStore.getState().pruneSessions(listedIds)
      useBinaryAnswerStore.getState().pruneSessions(listedIds)
      const liveIds = new Set(result.value.filter((session) => !session.archivedAt).map((session) => session.id))
      useGitChangesStore.getState().pruneSessionUi(liveIds)
      useSideChatStore.getState().pruneSessions(liveIds)
    } else {
      notify(result.error)
    }
  },
  markDeleting: (id) => {
    deletingEpoch += 1
    pendingDeleteIds.add(id)
    set({ deletingIds: new Set(get().deletingIds).add(id) })
  },
  confirmDeleting: (id) => {
    pendingDeleteIds.delete(id)
  },
  clearDeleting: (id) => {
    deletingEpoch += 1
    pendingDeleteIds.delete(id)
    const deletingIds = new Set(get().deletingIds)
    deletingIds.delete(id)
    set({ deletingIds })
  },
  openDeleteDetails: (id, message, reconfirm) => set({ deleteDetails: reconfirm ? { id, message, reconfirm: true } : { id, message } }),
  closeDeleteDetails: () => set({ deleteDetails: null }),
  open: (id, userAction) => {
    const key = `${id}:${userAction === true}`
    const forcedKey = `${id}:true`
    if (key !== forcedKey) {
      const inFlightForced = openPromises.get(forcedKey)
      if (inFlightForced) return inFlightForced
    }
    const existing = openPromises.get(key)
    if (existing) return existing
    set({ openingCounts: addOpening(get().openingCounts, id, 1) })
    const forced = userAction === true
    if (forced) set({ startingIds: new Set(get().startingIds).add(id), startSeq: { ...get().startSeq, [id]: (get().startSeq[id] ?? 0) + 1 } })
    const promise = (async () => {
      try {
        const result = await window.refract.sessions.open(id, userAction)
        if (!result.ok) {
          notify(result.error)
          return null
        }
        return result.value
      } finally {
        set({ openingCounts: addOpening(get().openingCounts, id, -1) })
        if (forced) {
          const startingIds = new Set(get().startingIds)
          startingIds.delete(id)
          set({ startingIds })
        }
        openPromises.delete(key)
      }
    })()
    openPromises.set(key, promise)
    return promise
  },
  create: async (repositoryId, baseBranch) => {
    // Issue #620, UX consult item 2 decision 6: a caller that fires while this repository's own
    // create is already in flight gets turned away here instead of issuing a second IPC round-trip
    // / worktree.
    if (get().creatingRepositoryIds.has(repositoryId)) {
      return { ok: false, error: { code: 'invalid-argument', message: 'A session is already being created for this project.' } }
    }
    set({ creatingRepositoryIds: new Set(get().creatingRepositoryIds).add(repositoryId) })
    try {
      const result = await window.refract.sessions.create({ repositoryId, baseBranch })
      if (result.ok) {
        await get().refresh()
        // Issue #1205: creating a Session is an explicit action, so it starts the agent; started
        // before the pane mounts so the pane's passive open joins this forced one.
        void get().open(result.value.id, true)
        useSplitStore.getState().replaceFocused(result.value.id)
        useSessionListStore.getState().openRepositoryGroup(repositoryId)
      }
      return result
    } finally {
      const creatingRepositoryIds = new Set(get().creatingRepositoryIds)
      creatingRepositoryIds.delete(repositoryId)
      set({ creatingRepositoryIds })
    }
  },
  rename: async (id, name) => {
    const result = await window.refract.sessions.rename(id, name)
    if (!result.ok) notify(result.error)
    return result.ok
  },
  archive: async (id, includeChildren) => {
    const result =
      includeChildren === undefined
        ? await window.refract.sessions.archive(id)
        : await window.refract.sessions.archive(id, includeChildren)
    if (!result.ok) notify(result.error)
    return result.ok
  },
  restore: async (id) => {
    // #735 decision 20, same accepted departure as `create()` above: captured before the call --
    // the Session is still in `sessions` (archived or not) either way, and its `repositoryId` never
    // changes across a restore.
    const repositoryId = get().sessions.find((session) => session.id === id)?.repositoryId
    const result = await window.refract.sessions.restore(id)
    if (!result.ok) notify(result.error)
    else if (repositoryId) useSessionListStore.getState().openRepositoryGroup(repositoryId)
    return result.ok
  },
  setHidden: async (id, hidden) => {
    const result = await window.refract.sessions.setHidden(id, hidden)
    if (!result.ok) notify(result.error)
    return result.ok
  },
  stopAgent: async (id) => {
    const result = await window.refract.sessions.stopAgent(id)
    if (!result.ok) notify(result.error)
    return result.ok
  }
}))
