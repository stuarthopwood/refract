// "Pull from origin" shows only where origin exists, and every outcome reads back to the developer (FR-942).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RepositoryRemote } from '../../../shared/model'

const mocks = vi.hoisted(() => ({ notify: vi.fn(), notifyQuiet: vi.fn(), notifyPersistentError: vi.fn(), pullOrigin: vi.fn(), warning: vi.fn() }))

vi.mock('@/state', () => ({ notify: mocks.notify, notifyQuiet: mocks.notifyQuiet, notifyPersistentError: mocks.notifyPersistentError }))
vi.mock('sonner', () => ({ toast: { warning: mocks.warning } }))

import { pullOriginMenuState, pullOriginNotice, pullProjectFromOrigin } from './pullOrigin'

beforeEach(() => {
  mocks.notify.mockReset()
  mocks.notifyQuiet.mockReset()
  mocks.notifyPersistentError.mockReset()
  mocks.warning.mockReset()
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
  const project = { id: 'r1', name: 'App' }

  it('Given several commits arrived, When the pull finishes, Then the notice counts them in the branch and names the Project', () => {
    expect(pullOriginNotice({ outcome: 'pulled', branch: 'main', commits: 3 }, project)).toEqual({
      tone: 'quiet',
      id: 'pull-origin:r1',
      text: 'Pulled 3 commits into main for App'
    })
  })

  it('Given one commit arrived, When the pull finishes, Then the notice is singular', () => {
    expect(pullOriginNotice({ outcome: 'pulled', branch: 'dev', commits: 1 }, project).text).toBe('Pulled 1 commit into dev for App')
  })

  it('Given nothing new upstream, When the pull finishes, Then the notice names the Project as up to date', () => {
    expect(pullOriginNotice({ outcome: 'upToDate', branch: 'main' }, project)).toMatchObject({ tone: 'quiet', text: 'App is already up to date' })
  })

  it('Given a refusal, When the pull finishes, Then the notice is a warning naming the Project and carrying the message', () => {
    expect(pullOriginNotice({ outcome: 'refused', reason: 'dirty', message: 'Commit or stash your changes first.' }, project)).toEqual({
      tone: 'warning',
      id: 'pull-origin:r1',
      text: "Couldn't pull App: Commit or stash your changes first."
    })
  })

  it('Given two Projects, When each pull finishes, Then their toast ids differ', () => {
    const result = { outcome: 'upToDate', branch: 'main' } as const
    expect(pullOriginNotice(result, project).id).not.toBe(pullOriginNotice(result, { id: 'r2', name: 'App' }).id)
  })
})

describe('pullProjectFromOrigin', () => {
  const project = { id: 'r1', name: 'App' }

  it('Given a successful pull, When it runs, Then the Project is pulled by id and the result is shown quietly under its own id', async () => {
    mocks.pullOrigin.mockResolvedValue({ ok: true, value: { outcome: 'pulled', branch: 'main', commits: 2 } })
    await pullProjectFromOrigin(project)
    expect(mocks.pullOrigin).toHaveBeenCalledWith('r1')
    expect(mocks.notifyQuiet).toHaveBeenCalledWith('Pulled 2 commits into main for App', 'pull-origin:r1')
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
    expect(mocks.warning).not.toHaveBeenCalled()
  })

  it('Given a refusal, When it runs, Then the message stays on screen as a warning, not an error', async () => {
    mocks.pullOrigin.mockResolvedValue({ ok: true, value: { outcome: 'refused', reason: 'diverged', message: 'main has diverged from origin/main.' } })
    await pullProjectFromOrigin(project)
    expect(mocks.warning).toHaveBeenCalledWith("Couldn't pull App: main has diverged from origin/main.", {
      id: 'pull-origin:r1',
      duration: Infinity,
      closeButton: true
    })
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
    expect(mocks.notifyQuiet).not.toHaveBeenCalled()
  })

  it('Given the command fails, When it runs, Then the IPC error is shown', async () => {
    const error = { code: 'internal', message: 'git not found' }
    mocks.pullOrigin.mockResolvedValue({ ok: false, error })
    await pullProjectFromOrigin(project)
    expect(mocks.notify).toHaveBeenCalledWith(error)
    expect(mocks.notifyQuiet).not.toHaveBeenCalled()
  })

  it('Given the call throws, When it runs, Then the failure is shown persistently with the Project name and id', async () => {
    mocks.pullOrigin.mockRejectedValue(new Error('bridge closed'))
    await pullProjectFromOrigin(project)
    expect(mocks.notifyPersistentError).toHaveBeenCalledWith("Couldn't pull App: bridge closed", { id: 'pull-origin-error:r1' })
  })
})
