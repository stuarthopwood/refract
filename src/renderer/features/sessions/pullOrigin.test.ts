// "Pull from origin" shows only where origin exists, and every outcome reads back to the developer (FR-942).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RepositoryRemote } from '../../../shared/model'

const mocks = vi.hoisted(() => ({ notify: vi.fn(), notifyInfo: vi.fn(), notifyPersistentError: vi.fn(), pullOrigin: vi.fn() }))

vi.mock('@/state', () => ({ notify: mocks.notify, notifyInfo: mocks.notifyInfo, notifyPersistentError: mocks.notifyPersistentError }))

import { pullOriginMenuState, pullOriginNotice, pullProjectFromOrigin } from './pullOrigin'

beforeEach(() => {
  mocks.notify.mockReset()
  mocks.notifyInfo.mockReset()
  mocks.notifyPersistentError.mockReset()
  mocks.pullOrigin.mockReset()
  vi.stubGlobal('window', { refract: { repositories: { pullOrigin: mocks.pullOrigin } } })
})

describe('pullOriginMenuState', () => {
  const has = (hasOriginRemote: boolean): RepositoryRemote => ({ kind: 'has', host: 'github.com', hasOriginRemote })

  it.each<[string, RepositoryRemote | undefined]>([
    ['not yet read', undefined],
    ['none', { kind: 'none' }],
    ['unknown', { kind: 'unknown' }],
    ['a remote that is not origin', has(false)]
  ])('Given a Project whose remote is %s, When the menu is built, Then the pull entry is hidden', (_name, remote) => {
    expect(pullOriginMenuState(remote, false)).toBe('hidden')
    expect(pullOriginMenuState(remote, true)).toBe('hidden')
  })

  it('Given an origin remote, When no pull runs, Then the entry is idle', () => {
    expect(pullOriginMenuState(has(true), false)).toBe('idle')
  })

  it('Given an origin remote, When a pull runs, Then the entry is running', () => {
    expect(pullOriginMenuState(has(true), true)).toBe('running')
  })
})

describe('pullOriginNotice', () => {
  it('Given several commits arrived, When the pull finishes, Then the notice counts them in the branch', () => {
    expect(pullOriginNotice({ outcome: 'pulled', branch: 'main', commits: 3 })).toEqual({ tone: 'info', text: 'Pulled 3 commits into main' })
  })

  it('Given one commit arrived, When the pull finishes, Then the notice is singular', () => {
    expect(pullOriginNotice({ outcome: 'pulled', branch: 'dev', commits: 1 })).toEqual({ tone: 'info', text: 'Pulled 1 commit into dev' })
  })

  it('Given nothing new upstream, When the pull finishes, Then the notice says it is up to date', () => {
    expect(pullOriginNotice({ outcome: 'upToDate', branch: 'main' })).toEqual({ tone: 'info', text: 'Already up to date' })
  })

  it('Given a refusal, When the pull finishes, Then the notice is an error carrying its message', () => {
    expect(pullOriginNotice({ outcome: 'refused', reason: 'dirty', message: 'Commit or stash your changes first.' })).toEqual({
      tone: 'error',
      text: 'Commit or stash your changes first.'
    })
  })
})

describe('pullProjectFromOrigin', () => {
  const project = { id: 'r1', name: 'App' }

  it('Given a successful pull, When it runs, Then the Project is pulled by id and the result is shown as info', async () => {
    mocks.pullOrigin.mockResolvedValue({ ok: true, value: { outcome: 'pulled', branch: 'main', commits: 2 } })
    await pullProjectFromOrigin(project)
    expect(mocks.pullOrigin).toHaveBeenCalledWith('r1')
    expect(mocks.notifyInfo).toHaveBeenCalledWith('Pulled 2 commits into main')
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
  })

  it('Given a refusal, When it runs, Then the message stays on screen as an error', async () => {
    mocks.pullOrigin.mockResolvedValue({ ok: true, value: { outcome: 'refused', reason: 'diverged', message: 'main has diverged from origin/main.' } })
    await pullProjectFromOrigin(project)
    expect(mocks.notifyPersistentError).toHaveBeenCalledWith('main has diverged from origin/main.')
    expect(mocks.notifyInfo).not.toHaveBeenCalled()
  })

  it('Given the command fails, When it runs, Then the IPC error is shown', async () => {
    const error = { code: 'internal', message: 'git not found' }
    mocks.pullOrigin.mockResolvedValue({ ok: false, error })
    await pullProjectFromOrigin(project)
    expect(mocks.notify).toHaveBeenCalledWith(error)
    expect(mocks.notifyInfo).not.toHaveBeenCalled()
  })

  it('Given the call throws, When it runs, Then the failure is shown with the Project name', async () => {
    mocks.pullOrigin.mockRejectedValue(new Error('bridge closed'))
    await pullProjectFromOrigin(project)
    expect(mocks.notifyPersistentError).toHaveBeenCalledWith("Couldn't pull App from origin: bridge closed")
  })
})
