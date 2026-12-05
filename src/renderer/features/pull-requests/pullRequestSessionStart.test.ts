// The pull request detail's "New session" must ask for Project trust like every other start (FR-605);
// a fork never loads Project config, so it gets only its own warning (FR-609).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  findExistingSession: vi.fn(),
  requestSessionFromItem: vi.fn(),
  requestProjectSessionStart: vi.fn()
}))

vi.mock('@/features/sessions/startSessionFromItem', () => ({ findExistingSession: mocks.findExistingSession }))
vi.mock('@/features/sessions/startSessionRequest', () => ({
  requestSessionFromItem: mocks.requestSessionFromItem,
  requestProjectSessionStart: mocks.requestProjectSessionStart
}))

import { requestPullRequestSession } from './pullRequestSessionStart'

const ref = { kind: 'pull-request' as const, repositoryId: 'repo-1', number: 7 }
const handlers = () => ({ warnFork: vi.fn(), start: vi.fn() })

beforeEach(() => {
  for (const mock of [mocks.findExistingSession, mocks.requestSessionFromItem, mocks.requestProjectSessionStart]) mock.mockReset()
})

describe('requestPullRequestSession', () => {
  it('Given a pull request in this Project, When New session is clicked, Then the start waits behind the trust prompt', () => {
    const { warnFork, start } = handlers()
    requestPullRequestSession(ref, false, { warnFork, start })
    expect(mocks.requestProjectSessionStart).toHaveBeenCalledExactlyOnceWith('repo-1', start)
    expect(start).not.toHaveBeenCalled()
    expect(warnFork).not.toHaveBeenCalled()
  })

  it('Given a fork pull request, When New session is clicked, Then only the fork warning shows', () => {
    const { warnFork, start } = handlers()
    requestPullRequestSession(ref, true, { warnFork, start })
    expect(warnFork).toHaveBeenCalledTimes(1)
    expect(mocks.requestProjectSessionStart).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it('Given an open Session covers the pull request, When New session is clicked, Then it offers that Session and starts nothing', () => {
    mocks.findExistingSession.mockReturnValue({ id: 's1' })
    const { warnFork, start } = handlers()
    requestPullRequestSession(ref, false, { warnFork, start })
    expect(mocks.requestSessionFromItem).toHaveBeenCalledExactlyOnceWith(ref)
    expect(mocks.requestProjectSessionStart).not.toHaveBeenCalled()
    expect(warnFork).not.toHaveBeenCalled()
  })
})
