import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitChangesHeader, GitChangesSnapshot } from '../../shared/model'
import type { IpcError, Result } from '../../shared/ipc'
import type { HeadCommit } from '../../shared/ipc-git-changes'
import { canPush, DEFAULT_COMMIT_DRAFT, useGitChangesStore } from './git-changes-store'

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (code: IpcError['code'], message: string): Result<never> => ({ ok: false, error: { code, message } })

// The web tsconfig lib predates Promise.withResolvers, so the executor form is the only one that type-checks.
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const api = {
  list: vi.fn(),
  commit: vi.fn(),
  headCommit: vi.fn(),
  push: vi.fn(),
  createPullRequest: vi.fn()
}

const head = (over: Partial<HeadCommit> = {}): HeadCommit => ({ subject: 'Fix the thing', body: 'Because it broke.', pushed: false, ...over })
const typed = { subject: 'wip: half a message', body: 'still typing' }
const emptySession = { snapshot: null as GitChangesSnapshot | null, loading: false, loadError: null, actionError: null }

const state = () => useGitChangesStore.getState()
const actionError = (sessionId: string) => state().bySession[sessionId]?.actionError ?? null

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset()
  api.list.mockResolvedValue(ok({ snapshot: null }))
  vi.stubGlobal('window', { refract: { gitChanges: api } })
  useGitChangesStore.setState({
    bySession: { s1: { ...emptySession }, s2: { ...emptySession } },
    commitDraftsBySession: {},
    amendBySession: {},
    headCommitBySession: {},
    forcePushOfferBySession: {},
    remoteActionBySession: {}
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('canPush', () => {
  const header = (aheadBehind: GitChangesHeader['aheadBehind']): GitChangesHeader => ({ branch: 'feat/x', baseBranch: 'main', aheadBehind })

  it('Given a branch with no upstream, When asked, Then push is available for the first push', () => {
    expect(canPush(header(null))).toBe(true)
  })

  it('Given a branch ahead of its upstream, When asked, Then push is available', () => {
    expect(canPush(header({ ahead: 1, behind: 0 }))).toBe(true)
  })

  it('Given a branch both ahead and behind, When asked, Then push is available so the rejection can offer a force push', () => {
    expect(canPush(header({ ahead: 2, behind: 3 }))).toBe(true)
  })

  it('Given a branch level with its upstream, When asked, Then push is not available', () => {
    expect(canPush(header({ ahead: 0, behind: 0 }))).toBe(false)
  })

  it('Given a branch only behind its upstream, When asked, Then push is not available', () => {
    expect(canPush(header({ ahead: 0, behind: 4 }))).toBe(false)
  })
})

describe('Amend last commit draft', () => {
  it('Given a typed draft, When amend begins, Then the draft shows HEAD’s message and the typed text is kept aside', () => {
    state().setCommitDraft('s1', typed)

    state().beginAmend('s1', head())

    expect(state().commitDraftsBySession.s1).toEqual({ subject: 'Fix the thing', body: 'Because it broke.' })
    expect(state().amendBySession.s1).toEqual({ savedDraft: typed })
  })

  it('Given amend begun, When it ends, Then the typed draft comes back and the amend state is gone', () => {
    state().setCommitDraft('s1', typed)
    state().beginAmend('s1', head())

    state().endAmend('s1')

    expect(state().commitDraftsBySession.s1).toEqual(typed)
    expect('s1' in state().amendBySession).toBe(false)
  })

  it('Given the developer edits the prefilled message, When amend ends, Then the edits are dropped and the original draft returns', () => {
    state().setCommitDraft('s1', typed)
    state().beginAmend('s1', head())
    state().setCommitDraft('s1', { subject: 'Fix the thing, reworded', body: '' })

    state().endAmend('s1')

    expect(state().commitDraftsBySession.s1).toEqual(typed)
  })

  it('Given no draft was ever typed, When amend begins and ends, Then the draft returns to empty', () => {
    state().beginAmend('s1', head())
    expect(state().amendBySession.s1).toEqual({ savedDraft: DEFAULT_COMMIT_DRAFT })

    state().endAmend('s1')

    expect(state().commitDraftsBySession.s1).toEqual(DEFAULT_COMMIT_DRAFT)
  })

  it('Given amend already begun, When it begins again, Then the saved draft is not overwritten by the prefill', () => {
    state().setCommitDraft('s1', typed)
    state().beginAmend('s1', head())

    state().beginAmend('s1', head({ subject: 'Another head', body: '' }))
    state().endAmend('s1')

    expect(state().commitDraftsBySession.s1).toEqual(typed)
  })

  it('Given amend was never begun, When it ends, Then the draft is left alone', () => {
    state().setCommitDraft('s1', typed)

    state().endAmend('s1')

    expect(state().commitDraftsBySession.s1).toEqual(typed)
  })

  it('Given two Sessions, When one begins amend, Then the other keeps its own draft and state', () => {
    state().setCommitDraft('s2', { subject: 'other', body: '' })

    state().beginAmend('s1', head())

    expect(state().commitDraftsBySession.s2).toEqual({ subject: 'other', body: '' })
    expect('s2' in state().amendBySession).toBe(false)
  })

  it('Given amend begun, When the Session is forgotten, Then its amend, head commit and force push offer are dropped', () => {
    state().beginAmend('s1', head())
    useGitChangesStore.setState({ headCommitBySession: { s1: head() }, forcePushOfferBySession: { s1: null } })

    state().forgetSession('s1')

    expect(state().amendBySession).toEqual({})
    expect(state().headCommitBySession).toEqual({})
    expect(state().forcePushOfferBySession).toEqual({})
  })
})

describe('commit with amend', () => {
  it('Given a plain commit, When it lands, Then the backend is told amend is false and the amend state is untouched', async () => {
    api.commit.mockResolvedValue(ok(undefined))
    state().setCommitDraft('s1', typed)

    const result = await state().commit('s1', 'message')

    expect(result.ok).toBe(true)
    expect(api.commit).toHaveBeenCalledWith('s1', 'message', false)
    expect(state().commitDraftsBySession.s1).toEqual(typed)
  })

  it('Given amend begun on an unpushed commit, When the amend lands, Then the typed draft returns, amend and head are cleared, and no force push is offered', async () => {
    api.commit.mockResolvedValue(ok(undefined))
    state().setCommitDraft('s1', typed)
    useGitChangesStore.setState({ headCommitBySession: { s1: head({ pushed: false }) } })
    state().beginAmend('s1', head())

    const result = await state().commit('s1', 'Fix the thing', true)

    expect(result.ok).toBe(true)
    expect(api.commit).toHaveBeenCalledWith('s1', 'Fix the thing', true)
    expect(state().commitDraftsBySession.s1).toEqual(typed)
    expect('s1' in state().amendBySession).toBe(false)
    expect('s1' in state().headCommitBySession).toBe(false)
    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })

  it('Given amend begun on a pushed commit, When the amend lands, Then a force push is offered because a plain push would be rejected', async () => {
    api.commit.mockResolvedValue(ok(undefined))
    useGitChangesStore.setState({ headCommitBySession: { s1: head({ pushed: true }) } })
    state().beginAmend('s1', head({ pushed: true }))

    await state().commit('s1', 'Fix the thing', true)

    expect(state().forcePushOfferBySession.s1).toBeNull()
  })

  it('Given amend begun with no draft typed, When the amend lands, Then the draft is empty rather than left as HEAD’s message', async () => {
    api.commit.mockResolvedValue(ok(undefined))
    state().beginAmend('s1', head())

    await state().commit('s1', 'Fix the thing', true)

    expect(state().commitDraftsBySession.s1).toEqual(DEFAULT_COMMIT_DRAFT)
  })

  it('Given the amend fails, When it returns, Then the error row shows git’s message and the prefill and amend state stay for a retry', async () => {
    api.commit.mockResolvedValue(fail('git-failed', 'hook rejected the commit'))
    useGitChangesStore.setState({ headCommitBySession: { s1: head({ pushed: true }) } })
    state().setCommitDraft('s1', typed)
    state().beginAmend('s1', head({ pushed: true }))

    const result = await state().commit('s1', 'Fix the thing', true)

    expect(result).toEqual(fail('git-failed', 'hook rejected the commit'))
    expect(actionError('s1')).toBe('hook rejected the commit')
    expect(state().amendBySession.s1).toEqual({ savedDraft: typed })
    expect(state().commitDraftsBySession.s1).toEqual({ subject: 'Fix the thing', body: 'Because it broke.' })
    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })

  it('Given HEAD has no commit, When amend is refused with no-commits, Then that code reaches the caller', async () => {
    api.commit.mockResolvedValue(fail('no-commits', 'This branch has no commit yet'))

    const result = await state().commit('s1', 'msg', true)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('no-commits')
  })
})

describe('loadHeadCommit', () => {
  it('Given the backend answers, When loaded, Then HEAD is stored for the Session and returned without reloading the panel', async () => {
    api.headCommit.mockResolvedValue(ok(head({ pushed: true })))

    const result = await state().loadHeadCommit('s1')

    expect(result).toEqual(ok(head({ pushed: true })))
    expect(state().headCommitBySession.s1).toEqual(head({ pushed: true }))
    expect(api.list).not.toHaveBeenCalled()
  })

  it('Given the backend refuses, When loaded, Then the error row shows the message and nothing is stored', async () => {
    api.headCommit.mockResolvedValue(fail('no-commits', 'This branch has no commit yet'))

    const result = await state().loadHeadCommit('s1')

    expect(result.ok).toBe(false)
    expect(actionError('s1')).toBe('This branch has no commit yet')
    expect('s1' in state().headCommitBySession).toBe(false)
  })

  it('Given the call throws, When loaded, Then it fails with git-failed instead of rejecting', async () => {
    api.headCommit.mockRejectedValue(new Error('bridge down'))

    const result = await state().loadHeadCommit('s1')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('git-failed')
  })
})

describe('push', () => {
  it('Given a push that lands, When it returns, Then it passes the options, refreshes the panel and clears the running marker', async () => {
    api.push.mockResolvedValue(ok(undefined))

    const result = await state().push('s1', { forceWithLease: true })

    expect(result.ok).toBe(true)
    expect(api.push).toHaveBeenCalledWith('s1', { forceWithLease: true })
    expect(api.list).toHaveBeenCalledTimes(1)
    expect('s1' in state().remoteActionBySession).toBe(false)
  })

  it('Given a push in flight, When read, Then the Session is marked as pushing', async () => {
    const pending = deferred<Result<void>>()
    api.push.mockReturnValue(pending.promise)

    const running = state().push('s1')

    expect(state().remoteActionBySession.s1).toBe('push')
    pending.resolve(ok(undefined))
    await running
  })

  it('Given a push in flight, When a second push is requested, Then it is refused with worktree-busy and git is not run again', async () => {
    const pending = deferred<Result<void>>()
    api.push.mockReturnValue(pending.promise)
    const first = state().push('s1')

    const second = await state().push('s1')

    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.error.code).toBe('worktree-busy')
    expect(api.push).toHaveBeenCalledTimes(1)
    pending.resolve(ok(undefined))
    await first
  })

  it('Given a push in flight, When a pull request is requested, Then it is refused with worktree-busy and no PR call is made', async () => {
    const pending = deferred<Result<void>>()
    api.push.mockReturnValue(pending.promise)
    const first = state().push('s1')

    const refused = await state().createPullRequest('s1', { title: 't', body: '', draft: false })

    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.code).toBe('worktree-busy')
    expect(api.createPullRequest).not.toHaveBeenCalled()
    pending.resolve(ok(undefined))
    await first
  })

  it('Given a pull request in flight, When a push is requested, Then it is refused with worktree-busy', async () => {
    const pending = deferred<Result<{ number: number; url: string }>>()
    api.createPullRequest.mockReturnValue(pending.promise)
    const first = state().createPullRequest('s1', { title: 't', body: '', draft: false })

    const refused = await state().push('s1')

    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.code).toBe('worktree-busy')
    expect(api.push).not.toHaveBeenCalled()
    pending.resolve(ok({ number: 7, url: 'https://github.com/o/r/pull/7' }))
    await first
  })

  it('Given a push in flight in one Session, When another Session pushes, Then it runs', async () => {
    const pending = deferred<Result<void>>()
    api.push.mockReturnValueOnce(pending.promise).mockResolvedValue(ok(undefined))
    const first = state().push('s1')

    const other = await state().push('s2')

    expect(other.ok).toBe(true)
    expect(api.push).toHaveBeenCalledTimes(2)
    pending.resolve(ok(undefined))
    await first
  })

  it('Given a finished push, When another is requested, Then it runs because the marker was cleared', async () => {
    api.push.mockResolvedValue(ok(undefined))
    await state().push('s1')

    const again = await state().push('s1')

    expect(again.ok).toBe(true)
    expect(api.push).toHaveBeenCalledTimes(2)
  })

  it('Given a refused second push, When the first fails, Then its own error is what the row shows', async () => {
    const pending = deferred<Result<void>>()
    api.push.mockReturnValue(pending.promise)
    const first = state().push('s1')
    await state().push('s1')

    pending.resolve(fail('timeout', 'git push timed out'))
    await first

    expect(actionError('s1')).toBe('git push timed out')
  })

  it('Given a rejected push, When it returns, Then the rejection’s message is shown and a force push is offered', async () => {
    api.push.mockResolvedValue(fail('push-rejected', 'rejected: fetch first'))

    const result = await state().push('s1')

    expect(result).toEqual(fail('push-rejected', 'rejected: fetch first'))
    expect(actionError('s1')).toBe('rejected: fetch first')
    expect(state().forcePushOfferBySession.s1).toBeNull()
    expect('s1' in state().remoteActionBySession).toBe(false)
  })

  it.each(['timeout', 'git-failed', 'branch-missing'] as const)('Given a %s failure, When it returns, Then the message shows and no force push is offered', async (code) => {
    api.push.mockResolvedValue(fail(code, `push failed: ${code}`))

    await state().push('s1')

    expect(actionError('s1')).toBe(`push failed: ${code}`)
    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })

  it('Given a force push on offer, When a push lands, Then the offer is retired', async () => {
    useGitChangesStore.setState({ forcePushOfferBySession: { s1: null, s2: null } })
    api.push.mockResolvedValue(ok(undefined))

    await state().push('s1', { forceWithLease: true })

    expect('s1' in state().forcePushOfferBySession).toBe(false)
    expect(state().forcePushOfferBySession.s2).toBeNull()
  })

  it('Given a force push on offer, When a later push fails for another reason, Then the offer stays', async () => {
    useGitChangesStore.setState({ forcePushOfferBySession: { s1: null } })
    api.push.mockResolvedValue(fail('timeout', 'timed out'))

    await state().push('s1')

    expect(state().forcePushOfferBySession.s1).toBeNull()
  })

  it('Given the bridge throws, When pushing, Then it fails with git-failed and the marker is cleared', async () => {
    api.push.mockRejectedValue(new Error('bridge down'))

    const result = await state().push('s1')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('git-failed')
    expect('s1' in state().remoteActionBySession).toBe(false)
  })

  it('Given a failed push showing an error, When the next push starts, Then the old error is cleared first', async () => {
    api.push.mockResolvedValueOnce(fail('timeout', 'timed out'))
    await state().push('s1')
    const pending = deferred<Result<void>>()
    api.push.mockReturnValueOnce(pending.promise)

    const retry = state().push('s1')

    expect(actionError('s1')).toBeNull()
    pending.resolve(ok(undefined))
    await retry
  })

  it('Given the offer was set by a rejected amend, When offerForcePush is called, Then the Session is marked', () => {
    state().offerForcePush('s1')

    expect(state().forcePushOfferBySession).toEqual({ s1: null })
  })
})

describe('createPullRequest', () => {
  const input = { title: 'Add controls', body: 'Body text', draft: true }
  const created = { number: 12, url: 'https://github.com/o/r/pull/12' }

  it('Given a PR is opened, When it returns, Then the number and URL come back, the input is passed through and the panel refreshes', async () => {
    api.createPullRequest.mockResolvedValue(ok(created))

    const result = await state().createPullRequest('s1', input)

    expect(result).toEqual(ok(created))
    expect(api.createPullRequest).toHaveBeenCalledWith('s1', input)
    expect(api.list).toHaveBeenCalledTimes(1)
    expect(actionError('s1')).toBeNull()
    expect('s1' in state().remoteActionBySession).toBe(false)
  })

  it('Given a PR in flight, When read, Then the Session is marked as running a pull request', async () => {
    const pending = deferred<Result<typeof created>>()
    api.createPullRequest.mockReturnValue(pending.promise)

    const running = state().createPullRequest('s1', input)

    expect(state().remoteActionBySession.s1).toBe('pull-request')
    pending.resolve(ok(created))
    await running
  })

  it('Given the branch already has a PR, When the backend returns it, Then its number and URL reach the caller unchanged', async () => {
    const existing = { number: 3, url: 'https://github.com/o/r/pull/3' }
    api.createPullRequest.mockResolvedValue(ok(existing))

    const result = await state().createPullRequest('s1', input)

    expect(result).toEqual(ok(existing))
  })

  it('Given the push step is rejected, When it returns, Then the error row shows the message and a force push is offered', async () => {
    api.createPullRequest.mockResolvedValue(fail('push-rejected', 'rejected: non-fast-forward'))

    const result = await state().createPullRequest('s1', input)

    expect(result.ok).toBe(false)
    expect(actionError('s1')).toBe('rejected: non-fast-forward')
    expect(state().forcePushOfferBySession.s1).toBeNull()
  })

  it.each(['gh-not-found', 'no-github-remote', 'rate-limited', 'gh-failed'] as const)(
    'Given a %s failure, When it returns, Then the message shows, the code reaches the caller and no force push is offered',
    async (code) => {
      api.createPullRequest.mockResolvedValue(fail(code, `gh said: ${code}`))

      const result = await state().createPullRequest('s1', input)

      expect(result).toEqual(fail(code, `gh said: ${code}`))
      expect(actionError('s1')).toBe(`gh said: ${code}`)
      expect('s1' in state().forcePushOfferBySession).toBe(false)
    }
  )

  it('Given a force push on offer, When the PR lands, Then the offer is retired because the push step succeeded', async () => {
    useGitChangesStore.setState({ forcePushOfferBySession: { s1: null } })
    api.createPullRequest.mockResolvedValue(ok(created))

    await state().createPullRequest('s1', input)

    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })

  it('Given the bridge throws, When opening a PR, Then it fails with git-failed and the marker is cleared', async () => {
    api.createPullRequest.mockRejectedValue(new Error('bridge down'))

    const result = await state().createPullRequest('s1', input)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('git-failed')
    expect('s1' in state().remoteActionBySession).toBe(false)
  })
})

describe('force push offer lifetime', () => {
  const snapshot = (branch: string, aheadBehind: GitChangesHeader['aheadBehind']): GitChangesSnapshot => ({
    header: { branch, baseBranch: 'main', aheadBehind },
    groups: { conflicts: [], staged: [], changes: [], untracked: [] }
  })
  const report = async (next: GitChangesSnapshot) => {
    api.list.mockResolvedValue(ok({ snapshot: next }))
    await state().load('s1')
  }

  it('Given an offer made for main, When status reports feat-x, Then the offer disappears', async () => {
    await report(snapshot('main', { ahead: 1, behind: 1 }))
    state().offerForcePush('s1')
    expect(state().forcePushOfferBySession.s1).toBe('main')

    await report(snapshot('feat-x', { ahead: 1, behind: 1 }))

    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })

  it('Given an offer made for main, When status still reports main, Then the offer stays', async () => {
    await report(snapshot('main', { ahead: 1, behind: 1 }))
    state().offerForcePush('s1')

    await report(snapshot('main', { ahead: 2, behind: 0 }))

    expect(state().forcePushOfferBySession.s1).toBe('main')
  })

  it('Given an offer for main, When the branch has nothing left to push, Then the offer disappears', async () => {
    await report(snapshot('main', { ahead: 1, behind: 1 }))
    state().offerForcePush('s1')

    await report(snapshot('main', { ahead: 0, behind: 3 }))

    expect('s1' in state().forcePushOfferBySession).toBe(false)
  })
})
