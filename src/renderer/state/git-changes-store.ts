import { create } from 'zustand'
import type { GitChangesGroupKind, GitChangesHeader, GitChangesSnapshot, SessionStatus } from '../../shared/model'
import type { IpcError, Result } from '../../shared/ipc'
import type { CreatePullRequestInput, CreatePullRequestResult, GenerateCommitMessageResult, HeadCommit, PushOptions } from '../../shared/ipc-git-changes'
import { notify } from './notify'

type ListResult = Result<{ snapshot: GitChangesSnapshot | null }>

/** Every group starts open; a stable reference so a selector never returns a fresh object. */
export const DEFAULT_GROUP_OPEN: Record<GitChangesGroupKind, boolean> = { conflicts: true, staged: true, changes: true, untracked: true }

/** Absent means idle. `done` is the notice the panel keeps showing until it is dismissed or the next run. */
export type CommitGeneration =
  | { status: 'running'; model: string | null }
  | { status: 'done'; model: string; bytesSent: number; skipped: string[]; truncated: boolean }

/** Push is worth offering when the branch is ahead of its upstream or has none yet; `aheadBehind` is `null` without an upstream. */
export function canPush(header: GitChangesHeader): boolean {
  return header.aheadBehind === null || header.aheadBehind.ahead > 0
}

/** What one Session is running against the remote; only one at a time, mirroring the backend's own refusal. */
export type RemoteAction = 'push' | 'pull-request'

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
  /** Present while "Amend last commit" is ticked: the draft typed before the prefill, put back on untick. */
  amendBySession: Record<string, { savedDraft: { subject: string; body: string } }>
  headCommitBySession: Record<string, HeadCommit>
  /**
   * Set after a rejected push or an amend of a pushed commit: a plain push would fail, so Force push (with lease) may be offered.
   * The value is the branch the offer was made for (`null` before any status was read); the offer ends when the branch changes.
   */
  forcePushOfferBySession: Record<string, string | null>
  remoteActionBySession: Record<string, RemoteAction>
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
  /** `amend` rewrites HEAD with the message and allows an empty index. */
  commit(sessionId: string, message: string, amend?: boolean): Promise<Result<void>>
  /** Reads HEAD's message and whether the remote has it; a failure shows in the shared error row. */
  loadHeadCommit(sessionId: string): Promise<Result<HeadCommit>>
  /** Ticking amend: keeps the typed draft aside and fills the draft with HEAD's message. */
  beginAmend(sessionId: string, head: HeadCommit): void
  /** Unticking (or a finished amend): puts the typed draft back. */
  endAmend(sessionId: string): void
  /** Refused with `worktree-busy` while this Session already runs a push or pull request. */
  push(sessionId: string, options?: PushOptions): Promise<Result<void>>
  createPullRequest(sessionId: string, input: CreatePullRequestInput): Promise<Result<CreatePullRequestResult>>
  offerForcePush(sessionId: string): void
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

async function runAction<T>(
  sessionId: string,
  set: (fn: (state: GitChangesStoreState) => Partial<GitChangesStoreState>) => void,
  get: () => GitChangesStoreState,
  run: () => Promise<Result<T>>,
  options: { awaitRefresh?: boolean; skipRefresh?: boolean } = {}
): Promise<Result<T>> {
  set((state) => {
    const existing = state.bySession[sessionId]
    if (!existing || existing.actionError === null) return state
    return { bySession: { ...state.bySession, [sessionId]: { ...existing, actionError: null } } }
  })
  let result: Result<T>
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
  if (options.skipRefresh) return result
  if (options.awaitRefresh === false) void get().load(sessionId)
  else await get().load(sessionId)
  return result
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

function offerForcePushFor(state: GitChangesStoreState, sessionId: string): Record<string, string | null> {
  return { ...state.forcePushOfferBySession, [sessionId]: state.bySession[sessionId]?.snapshot?.header.branch ?? null }
}

/** An offer made for one branch must not outlive a switch to another (the switch can happen outside the app), nor a branch with nothing left to push. */
function reconcileForcePushOffer(offers: Record<string, string | null>, sessionId: string, header: GitChangesHeader): Record<string, string | null> {
  if (!(sessionId in offers)) return offers
  const offeredFor = offers[sessionId]
  const switched = offeredFor !== null && offeredFor !== header.branch
  const nothingToPush = header.aheadBehind !== null && header.aheadBehind.ahead === 0
  return switched || nothingToPush ? without(offers, sessionId) : offers
}

/** One push or pull request per Session; the backend refuses a second with `worktree-busy` too, this just keeps the renderer from sending it. */
async function runRemote<T>(
  sessionId: string,
  action: RemoteAction,
  set: (fn: (state: GitChangesStoreState) => Partial<GitChangesStoreState>) => void,
  get: () => GitChangesStoreState,
  run: () => Promise<Result<T>>
): Promise<Result<T>> {
  if (sessionId in get().remoteActionBySession) {
    return { ok: false, error: { code: 'worktree-busy', message: 'A push or pull request is already running for this Session' } }
  }
  set((state) => ({ remoteActionBySession: { ...state.remoteActionBySession, [sessionId]: action } }))
  try {
    // The reload need not hold the busy flag, and the caller's own result is already final.
    return await runAction(sessionId, set, get, run, { awaitRefresh: false })
  } finally {
    set((state) => ({ remoteActionBySession: without(state.remoteActionBySession, sessionId) }))
  }
}

/** A rejected push means the remote moved on, so a leased force push becomes available; any push that lands retires the offer. */
function noteRemoteOutcome(
  set: (fn: (state: GitChangesStoreState) => Partial<GitChangesStoreState>) => void,
  sessionId: string,
  result: Result<unknown>
): void {
  if (result.ok) set((state) => ({ forcePushOfferBySession: without(state.forcePushOfferBySession, sessionId) }))
  else if (result.error.code === 'push-rejected') set((state) => ({ forcePushOfferBySession: offerForcePushFor(state, sessionId) }))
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
      },
      forcePushOfferBySession: result.value.snapshot
        ? reconcileForcePushOffer(state.forcePushOfferBySession, sessionId, result.value.snapshot.header)
        : state.forcePushOfferBySession
    }
  })
}

export const useGitChangesStore = create<GitChangesStoreState>((set, get) => ({
  bySession: {},
  commitDraftsBySession: {},
  commitGenerationBySession: {},
  groupOpenBySession: {},
  folderOpenBySession: {},
  amendBySession: {},
  headCommitBySession: {},
  forcePushOfferBySession: {},
  remoteActionBySession: {},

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

  async commit(sessionId, message, amend = false) {
    const result = await runAction(sessionId, set, get, () => window.refract.gitChanges.commit(sessionId, message, amend), { awaitRefresh: false })
    if (!result.ok || !amend) return result
    // The rewritten commit differs from what the remote holds, so a plain push is rejected: offer the leased force push up front.
    const rewritesPushed = get().headCommitBySession[sessionId]?.pushed === true
    set((state) => ({
      commitDraftsBySession: { ...state.commitDraftsBySession, [sessionId]: state.amendBySession[sessionId]?.savedDraft ?? DEFAULT_COMMIT_DRAFT },
      amendBySession: without(state.amendBySession, sessionId),
      headCommitBySession: without(state.headCommitBySession, sessionId),
      forcePushOfferBySession: rewritesPushed ? offerForcePushFor(state, sessionId) : state.forcePushOfferBySession
    }))
    return result
  },

  async loadHeadCommit(sessionId) {
    const outcome = await runAction(
      sessionId,
      set,
      get,
      async () => {
        const result = await window.refract.gitChanges.headCommit(sessionId)
        if (!result.ok) return result
        set((state) => ({ headCommitBySession: { ...state.headCommitBySession, [sessionId]: result.value } }))
        return { ok: true, value: undefined }
      },
      { skipRefresh: true }
    )
    if (!outcome.ok) return outcome
    const head = get().headCommitBySession[sessionId]
    return head ? { ok: true, value: head } : { ok: false, error: { code: 'no-commits', message: 'This branch has no commit yet' } }
  },

  beginAmend(sessionId, head) {
    set((state) => {
      if (sessionId in state.amendBySession) return state
      const savedDraft = state.commitDraftsBySession[sessionId] ?? DEFAULT_COMMIT_DRAFT
      return {
        amendBySession: { ...state.amendBySession, [sessionId]: { savedDraft } },
        commitDraftsBySession: { ...state.commitDraftsBySession, [sessionId]: { subject: head.subject, body: head.body } }
      }
    })
  },

  endAmend(sessionId) {
    set((state) => {
      const amend = state.amendBySession[sessionId]
      if (!amend) return state
      return {
        amendBySession: without(state.amendBySession, sessionId),
        commitDraftsBySession: { ...state.commitDraftsBySession, [sessionId]: amend.savedDraft }
      }
    })
  },

  async push(sessionId, options) {
    const result = await runRemote(sessionId, 'push', set, get, () => window.refract.gitChanges.push(sessionId, options))
    noteRemoteOutcome(set, sessionId, result)
    return result
  },

  async createPullRequest(sessionId, input) {
    const result = await runRemote(sessionId, 'pull-request', set, get, () => window.refract.gitChanges.createPullRequest(sessionId, input))
    noteRemoteOutcome(set, sessionId, result)
    return result
  },

  offerForcePush(sessionId) {
    set((state) => ({ forcePushOfferBySession: offerForcePushFor(state, sessionId) }))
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
      const remote = {
        amendBySession: without(state.amendBySession, sessionId),
        headCommitBySession: without(state.headCommitBySession, sessionId),
        forcePushOfferBySession: without(state.forcePushOfferBySession, sessionId)
      }
      if (!(sessionId in state.bySession)) return { ...generation, ...remote }
      return { ...generation, ...remote, bySession: without(state.bySession, sessionId) }
    })
  }
}))
