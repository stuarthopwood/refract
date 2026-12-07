// Every Session start in a Project asks for trust first when the Project is untrusted (FR-605),
// once per app run (FR-612); a fork pull request never offers trust (FR-609).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '../../../shared/model'

const mocks = vi.hoisted(() => ({
  repositories: [] as { id: string; trusted?: boolean }[],
  setTrusted: vi.fn(),
  notifyPersistentError: vi.fn(),
  createSessionFromItem: vi.fn(),
  findExistingSession: vi.fn(),
  pullRequestDetail: vi.fn()
}))

vi.mock('@/state', () => ({
  useRepositoriesStore: { getState: () => ({ repositories: mocks.repositories, setTrusted: mocks.setTrusted }) },
  useSplitStore: { getState: () => ({ replaceFocused: vi.fn() }) },
  useViewStore: { getState: () => ({ openChat: vi.fn() }) },
  notifyPersistentError: mocks.notifyPersistentError
}))
vi.mock('./startSessionFromItem', () => ({
  createSessionFromItem: mocks.createSessionFromItem,
  findExistingSession: mocks.findExistingSession
}))

import {
  requestProjectSessionStart,
  requestSessionFromItem,
  startWithoutTrusting,
  trustProjectAndStart,
  useStartSessionRequestStore
} from './startSessionRequest'

// The asked-set is module state that lives for the app run, so each test gets its own Project id.
let nextId = 0
function project(trusted?: boolean): string {
  const id = `repo-${++nextId}`
  mocks.repositories.push(trusted === undefined ? { id } : { id, trusted })
  return id
}
const pending = () => useStartSessionRequestStore.getState().pending

beforeEach(() => {
  mocks.repositories.length = 0
  for (const mock of [mocks.setTrusted, mocks.notifyPersistentError, mocks.createSessionFromItem, mocks.findExistingSession, mocks.pullRequestDetail]) {
    mock.mockReset()
  }
  mocks.setTrusted.mockResolvedValue(null)
  mocks.createSessionFromItem.mockResolvedValue(null)
  useStartSessionRequestStore.setState({ pending: null })
  vi.stubGlobal('window', { refract: { pullRequests: { detail: mocks.pullRequestDetail } } })
})

describe('requestProjectSessionStart', () => {
  it('Given a trusted Project, When a start is requested, Then it runs at once with no prompt', () => {
    const start = vi.fn()
    requestProjectSessionStart(project(true), start)
    expect(start).toHaveBeenCalledTimes(1)
    expect(pending()).toBeNull()
  })

  it('Given an untrusted Project, When a start is requested, Then it waits behind the trust prompt', () => {
    const start = vi.fn()
    const id = project(false)
    requestProjectSessionStart(id, start)
    expect(start).not.toHaveBeenCalled()
    expect(pending()).toMatchObject({ kind: 'untrusted-project', repositoryId: id })
  })

  it('Given a Project with no recorded decision, When a start is requested, Then it is treated as untrusted', () => {
    requestProjectSessionStart(project(), vi.fn())
    expect(pending()?.kind).toBe('untrusted-project')
  })

  it('Given an unknown Project id, When a start is requested, Then it runs at once', () => {
    const start = vi.fn()
    requestProjectSessionStart('no-such-project', start)
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('Given the prompt was answered with Start without trusting, When the same Project starts again, Then it starts without asking', async () => {
    const start = vi.fn()
    const id = project(false)
    requestProjectSessionStart(id, start)
    await startWithoutTrusting(pending() as Parameters<typeof startWithoutTrusting>[0])
    expect(start).toHaveBeenCalledTimes(1)
    expect(mocks.setTrusted).not.toHaveBeenCalled()

    useStartSessionRequestStore.setState({ pending: null })
    requestProjectSessionStart(id, start)
    expect(start).toHaveBeenCalledTimes(2)
    expect(pending()).toBeNull()
  })

  it('Given one Project was asked about, When another untrusted Project starts, Then that one still asks', async () => {
    const asked = project(false)
    requestProjectSessionStart(asked, vi.fn())
    await startWithoutTrusting(pending() as Parameters<typeof startWithoutTrusting>[0])
    useStartSessionRequestStore.setState({ pending: null })

    requestProjectSessionStart(project(false), vi.fn())
    expect(pending()?.kind).toBe('untrusted-project')
  })
})

describe('trustProjectAndStart', () => {
  it('Given the developer trusts the Project, When confirmed, Then trust is saved before the Session starts', async () => {
    const order: string[] = []
    mocks.setTrusted.mockImplementation(async () => {
      order.push('trust')
      return null
    })
    const start = vi.fn(() => void order.push('start'))
    const id = project(false)
    requestProjectSessionStart(id, start)
    await trustProjectAndStart(pending() as Parameters<typeof trustProjectAndStart>[0])
    expect(mocks.setTrusted).toHaveBeenCalledWith(id, true)
    expect(order).toEqual(['trust', 'start'])
  })

  it('Given saving trust fails, When confirmed, Then the Session does not start and the failure is shown', async () => {
    mocks.setTrusted.mockResolvedValue('registry is read-only')
    const start = vi.fn()
    requestProjectSessionStart(project(false), start)
    await trustProjectAndStart(pending() as Parameters<typeof trustProjectAndStart>[0])
    expect(start).not.toHaveBeenCalled()
    expect(mocks.notifyPersistentError).toHaveBeenCalledWith(expect.stringContaining('registry is read-only'))
  })
})

describe('requestSessionFromItem', () => {
  const pullRequest = (repositoryId: string) => ({ kind: 'pull-request' as const, repositoryId, number: 7 })

  it('Given a fork pull request in an untrusted Project, When started, Then only the fork warning shows and trust is not offered', async () => {
    mocks.pullRequestDetail.mockResolvedValue({ ok: true, value: { isFork: true, headRepositoryOwner: 'mallory' } })
    await requestSessionFromItem(pullRequest(project(false)))
    expect(pending()).toMatchObject({ kind: 'fork', owner: 'mallory' })
    expect(mocks.createSessionFromItem).not.toHaveBeenCalled()
  })

  it('Given the pull request cannot be looked up, When started, Then it fails closed to the fork warning', async () => {
    mocks.pullRequestDetail.mockResolvedValue({ ok: false, error: { code: 'git-failed', message: 'offline' } })
    await requestSessionFromItem(pullRequest(project(true)))
    expect(pending()).toMatchObject({ kind: 'fork', owner: null })
  })

  it('Given a same-repository pull request in an untrusted Project, When started, Then the trust prompt shows and the start waits', async () => {
    mocks.pullRequestDetail.mockResolvedValue({ ok: true, value: { isFork: false } })
    const id = project(false)
    await requestSessionFromItem(pullRequest(id))
    expect(pending()).toMatchObject({ kind: 'untrusted-project', repositoryId: id })
    expect(mocks.createSessionFromItem).not.toHaveBeenCalled()

    await startWithoutTrusting(pending() as Parameters<typeof startWithoutTrusting>[0])
    expect(mocks.createSessionFromItem).toHaveBeenCalledWith(pullRequest(id))
  })

  it('Given an issue in a trusted Project, When started, Then the Session is created with no prompt', async () => {
    const ref = { kind: 'issue' as const, repositoryId: project(true), number: 3 }
    await requestSessionFromItem(ref)
    expect(mocks.createSessionFromItem).toHaveBeenCalledWith(ref)
    expect(pending()).toBeNull()
    expect(mocks.pullRequestDetail).not.toHaveBeenCalled()
  })

  it('Given an open Session already covers the item, When started, Then it offers that Session instead of asking for trust', async () => {
    const existing = { id: 's1', name: 'Fix it' } as Session
    mocks.findExistingSession.mockReturnValue(existing)
    await requestSessionFromItem({ kind: 'issue', repositoryId: project(false), number: 3 })
    expect(pending()).toMatchObject({ kind: 'existing', existing })
  })
})
