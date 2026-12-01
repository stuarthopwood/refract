import { create } from 'zustand'
import type { GitChangesGroupKind, GitChangesSnapshot, SessionStatus } from '../../shared/model'
import type { IpcError, Result } from '../../shared/ipc'
import type { GenerateCommitMessageResult } from '../../shared/ipc-git-changes'
import { notify } from './notify'

type ListResult = Result<{ snapshot: GitChangesSnapshot | null }>

/** Every group starts open; a stable reference so a selector never returns a fresh object. */
export const DEFAULT_GROUP_OPEN: Record<GitChangesGroupKind, boolean> = { conflicts: true, staged: true, changes: true, untracked: true }

/** Absent means idle. `done` is the notice the panel keeps showing until it is dismissed or the next run. */
export type CommitGeneration =
  | { status: 'running'; model: string | null }
  | { status: 'done'; model: string; bytesSent: number; skipped: string[]; truncated: boolean }

interface GitChangesSessionState {
  snapshot: GitChangesSnapshot | null
  loading: boolean
  loadError: string | null
  actionError: string | null
}

interface GitChangesStoreState {
  bySession: Record<string, GitChangesSessionState>
  commitDraftsBySession: Record<string, { subject: string; body: string }>
  commitGenerationBySession: Record<string, CommitGeneration>
  /** Held here, not in the panel, so a tab switch (unmount) keeps which groups the user collapsed (#2075 FR-028). */
  groupOpenBySession: Record<string, Record<GitChangesGroupKind, boolean>>
  /** Folder headers inside a group; a key absent from the map is open (see `folderKey`). */
  folderOpenBySession: Record<string, Record<string, boolean>>
  load(sessionId: string): Promise<void>
  /** `awaitRefresh: false` returns once git answers; the follow-up reload still runs. */
  stage(sessionId: string, paths: string[], options?: { awaitRefresh?: boolean }): Promise<Result<void>>
  unstage(sessionId: string, paths: string[], options?: { awaitRefresh?: boolean }): Promise<Result<void>>
  stageAll(sessionId: string, group: 'changes' | 'untracked'): Promise<Result<void>>
  unstageAll(sessionId: string): Promise<Result<void>>
  /** Restores or deletes only these file paths in one group; never a folder, never `conflicts` (#1839). Not recoverable. */
  discard(
    sessionId: string,
    group: 'changes' | 'staged' | 'untracked',
    paths: string[],
    options?: { awaitRefresh?: boolean }
  ): Promise<Result<void>>
  commit(sessionId: string, message: string): Promise<Result<void>>
  /**
   * Runs one generation; only a success touches the draft. A failure raises an error toast and leaves subject and body
   * as they were; a cancel is silent. `model` is the resolved name the panel shows while it runs.
   */
  generateCommitMessage(sessionId: string, model: string | null): Promise<Result<GenerateCommitMessageResult>>
  cancelCommitMessage(sessionId: string): Promise<void>
  dismissCommitGeneration(sessionId: string): void
  handleStatusTransition(sessionId: string, status: SessionStatus): void
  dismissActionError(sessionId: string): void
  setCommitDraft(sessionId: string, draft: { subject: string; body: string }): void
  setGroupOpen(sessionId: string, group: GitChangesGroupKind, open: boolean): void
  setFolderOpen(sessionId: string, key: string, open: boolean): void
  /** Drops the commit drafts and group state of every Session not in `keepIds`. */
  pruneSessionUi(keepIds: Set<string>): void
  forgetSession(sessionId: string): void
}

const lastKnownStatus = new Map<string, SessionStatus>()

const loadInFlight = new Map<string, Promise<void>>()
const loadQueued = new Map<string, { promise: Promise<void>; resolve: () => void }>()
const loadGeneration = new Map<string, number>()

export const DEFAULT_COMMIT_DRAFT = { subject: '', body: '' }

/** Sessions whose Cancel was pressed; their late answer, whatever it holds, must not fill the draft. */
const cancelledRuns = new Set<string>()

function withoutGeneration(state: GitChangesStoreState, sessionId: string): Partial<GitChangesStoreState> {
  if (!(sessionId in state.commitGenerationBySession)) return state
  const next = { ...state.commitGenerationBySession }
  delete next[sessionId]
  return { commitGenerationBySession: next }
}

async function runAction(
  sessionId: string,
  set: (fn: (state: GitChangesStoreState) => Partial<GitChangesStoreState>) => void,
  get: () => GitChangesStoreState,
  run: () => Promise<Result<void>>,
  options: { awaitRefresh?: boolean } = {}
): Promise<Result<void>> {
  set((state) => {
    const existing = state.bySession[sessionId]
    if (!existing || existing.actionError === null) return state
    return { bySession: { ...state.bySession, [sessionId]: { ...existing, actionError: null } } }
  })
  let result: Result<void>
  try {
    result = await run()
  } catch {
    result = { ok: false, error: { code: 'git-failed', message: 'That action failed' } }
    set((state) => {
      const existing = state.bySession[sessionId]
      if (!existing) return state
      return { bySession: { ...state.bySession, [sessionId]: { ...existing, actionError: result.ok ? null : result.error.message } } }
    })
    return result
  }
  if (!result.ok) {
    set((state) => {
      const existing = state.bySession[sessionId]
      if (!existing) return state
      return {
        bySession: { ...state.bySession, [sessionId]: { ...existing, actionError: result.ok ? null : result.error.message } }
      }
    })
    return result
  }
  if (options.awaitRefresh === false) void get().load(sessionId)
  else await get().load(sessionId)
  return result
}

async function performLoad(
  sessionId: string,
  set: (fn: (state: GitChangesStoreState) => Partial<GitChangesStoreState>) => void
): Promise<void> {
  const generation = (loadGeneration.get(sessionId) ?? 0) + 1
  loadGeneration.set(sessionId, generation)
  set((state) => {
    const existing = state.bySession[sessionId]
    return {
      bySession: {
        ...state.bySession,
        [sessionId]: {
          snapshot: existing?.snapshot ?? null,
          loading: true,
          loadError: null,
          actionError: existing?.actionError ?? null
        }
      }
    }
  })
  let result: ListResult
  try {
    result = await window.refract.gitChanges.list(sessionId)
  } catch {
    if (loadGeneration.get(sessionId) !== generation) return
    set((state) => {
      const existing = state.bySession[sessionId]
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: {
            snapshot: existing?.snapshot ?? null,
            loading: false,
            loadError: `Couldn't load this Session's Git changes`,
            actionError: existing?.actionError ?? null
          }
        }
      }
    })
    return
  }
  if (loadGeneration.get(sessionId) !== generation) return
  if (!result.ok) {
    set((state) => {
      const existing = state.bySession[sessionId]
      return {
        bySession: {
          ...state.bySession,
          [sessionId]: {
            snapshot: existing?.snapshot ?? null,
            loading: false,
            loadError: result.error.message,
            actionError: existing?.actionError ?? null
          }
        }
      }
    })
    return
  }
  set((state) => {
    const existing = state.bySession[sessionId]
    return {
      bySession: {
        ...state.bySession,
        [sessionId]: {
          snapshot: result.value.snapshot,
          loading: false,
          loadError: null,
          actionError: existing?.actionError ?? null
        }
      }
    }
  })
}

export const useGitChangesStore = create<GitChangesStoreState>((set, get) => ({
  bySession: {},
  commitDraftsBySession: {},
  commitGenerationBySession: {},
  groupOpenBySession: {},
  folderOpenBySession: {},

  async load(sessionId) {
    const queued = loadQueued.get(sessionId)
    if (queued) return queued.promise

    const inFlight = loadInFlight.get(sessionId)
    if (inFlight) {
      let resolveQueued!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveQueued = resolve
      })
      loadQueued.set(sessionId, { promise, resolve: resolveQueued })
      void inFlight.finally(() => {
        const next = loadQueued.get(sessionId)
        if (!next) return
        loadQueued.delete(sessionId)
        const nextPass = performLoad(sessionId, set)
        loadInFlight.set(sessionId, nextPass)
        void nextPass.finally(() => {
          if (loadInFlight.get(sessionId) === nextPass) loadInFlight.delete(sessionId)
          next.resolve()
        })
      })
      return promise
    }

    const pass = performLoad(sessionId, set)
    loadInFlight.set(sessionId, pass)
    try {
      await pass
    } finally {
      if (loadInFlight.get(sessionId) === pass) loadInFlight.delete(sessionId)
    }
  },

  async stage(sessionId, paths, options) {
    if (paths.length === 0) return { ok: true, value: undefined }
    return runAction(sessionId, set, get, () => window.refract.gitChanges.stage(sessionId, paths), options)
  },

  async unstage(sessionId, paths, options) {
    if (paths.length === 0) return { ok: true, value: undefined }
    return runAction(sessionId, set, get, () => window.refract.gitChanges.unstage(sessionId, paths), options)
  },

  async stageAll(sessionId, group) {
    return runAction(sessionId, set, get, () => window.refract.gitChanges.stageAll(sessionId, group))
  },

  async unstageAll(sessionId) {
    return runAction(sessionId, set, get, () => window.refract.gitChanges.unstageAll(sessionId))
  },

  async discard(sessionId, group, paths, options) {
    if (paths.length === 0) return { ok: true, value: undefined }
    return runAction(sessionId, set, get, () => window.refract.gitChanges.discard(sessionId, group, paths), options)
  },

  async commit(sessionId, message) {
    return runAction(sessionId, set, get, () => window.refract.gitChanges.commit(sessionId, message), { awaitRefresh: false })
  },

  async generateCommitMessage(sessionId, model) {
    if (get().commitGenerationBySession[sessionId]?.status === 'running') {
      return { ok: false, error: { code: 'duplicate', message: 'A commit message is already being generated for this Session' } }
    }
    cancelledRuns.delete(sessionId)
    set((state) => ({ commitGenerationBySession: { ...state.commitGenerationBySession, [sessionId]: { status: 'running', model } } }))
    let result: Result<GenerateCommitMessageResult>
    try {
      result = await window.refract.gitChanges.generateCommitMessage(sessionId)
    } catch {
      const error: IpcError = { code: 'omp-probe-failed', message: `Couldn't generate a commit message` }
      result = { ok: false, error }
    }
    const cancelled = cancelledRuns.delete(sessionId)
    if (cancelled || !result.ok) {
      set((state) => withoutGeneration(state, sessionId))
      if (cancelled) return { ok: false, error: { code: 'cancelled', message: 'Cancelled' } }
      if (!result.ok && result.error.code !== 'cancelled') notify(result.error, sessionId)
      return result
    }
    const { subject, body, model: usedModel, bytesSent, skipped, truncated } = result.value
    set((state) => ({
      commitDraftsBySession: { ...state.commitDraftsBySession, [sessionId]: { subject, body } },
      commitGenerationBySession: { ...state.commitGenerationBySession, [sessionId]: { status: 'done', model: usedModel, bytesSent, skipped, truncated } }
    }))
    return result
  },

  async cancelCommitMessage(sessionId) {
    if (get().commitGenerationBySession[sessionId]?.status !== 'running') return
    cancelledRuns.add(sessionId)
    const result = await window.refract.gitChanges.cancelCommitMessage(sessionId).catch(() => null)
    if (result?.ok === false) {
      // The run was not stopped, so its answer is still wanted.
      cancelledRuns.delete(sessionId)
      notify(result.error, sessionId)
    }
  },

  dismissCommitGeneration(sessionId) {
    set((state) => (state.commitGenerationBySession[sessionId]?.status === 'done' ? withoutGeneration(state, sessionId) : state))
  },

  handleStatusTransition(sessionId, status) {
    const previous = lastKnownStatus.get(sessionId)
    lastKnownStatus.set(sessionId, status)
    if (previous === 'working' && status !== 'working' && sessionId in get().bySession) {
      void get().load(sessionId)
    }
  },

  dismissActionError(sessionId) {
    set((state) => {
      const existing = state.bySession[sessionId]
      if (!existing || existing.actionError === null) return state
      return { bySession: { ...state.bySession, [sessionId]: { ...existing, actionError: null } } }
    })
  },

  setCommitDraft(sessionId, draft) {
    set((state) => ({ commitDraftsBySession: { ...state.commitDraftsBySession, [sessionId]: draft } }))
  },

  setGroupOpen(sessionId, group, open) {
    set((state) => {
      const current = state.groupOpenBySession[sessionId] ?? DEFAULT_GROUP_OPEN
      if (current[group] === open) return state
      return { groupOpenBySession: { ...state.groupOpenBySession, [sessionId]: { ...current, [group]: open } } }
    })
  },

  setFolderOpen(sessionId, key, open) {
    set((state) => {
      const current = state.folderOpenBySession[sessionId] ?? {}
      if ((current[key] ?? true) === open) return state
      return { folderOpenBySession: { ...state.folderOpenBySession, [sessionId]: { ...current, [key]: open } } }
    })
  },

  pruneSessionUi(keepIds) {
    set((state) => {
      const drafts = Object.entries(state.commitDraftsBySession).filter(([id]) => keepIds.has(id))
      const groups = Object.entries(state.groupOpenBySession).filter(([id]) => keepIds.has(id))
      const folders = Object.entries(state.folderOpenBySession).filter(([id]) => keepIds.has(id))
      const unchanged =
        drafts.length === Object.keys(state.commitDraftsBySession).length &&
        groups.length === Object.keys(state.groupOpenBySession).length &&
        folders.length === Object.keys(state.folderOpenBySession).length
      if (unchanged) return state
      return {
        commitDraftsBySession: Object.fromEntries(drafts),
        groupOpenBySession: Object.fromEntries(groups),
        folderOpenBySession: Object.fromEntries(folders)
      }
    })
  },

  forgetSession(sessionId) {
    loadGeneration.set(sessionId, (loadGeneration.get(sessionId) ?? 0) + 1)
    set((state) => {
      const generation = withoutGeneration(state, sessionId)
      if (!(sessionId in state.bySession)) return generation
      const bySession = { ...state.bySession }
      delete bySession[sessionId]
      return { ...generation, bySession }
    })
  }
}))
