// The row menu's trust entry names the change it will make and flips the Project's trust (FR-616).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ setTrusted: vi.fn(), notifyPersistentError: vi.fn() }))

vi.mock('@/state', () => ({
  useRepositoriesStore: { getState: () => ({ setTrusted: mocks.setTrusted }) },
  notifyPersistentError: mocks.notifyPersistentError
}))

import { buildRepositoryActions, toggleProjectTrust } from './repositoryActions'

beforeEach(() => {
  mocks.setTrusted.mockReset()
  mocks.notifyPersistentError.mockReset()
  mocks.setTrusted.mockResolvedValue(null)
})

describe('buildRepositoryActions trust entry', () => {
  const handlers = (onToggleTrust = vi.fn(), onPullOrigin = vi.fn()) => ({
    onRename: vi.fn(),
    onColour: vi.fn(),
    onReport: vi.fn(),
    onRemove: vi.fn(),
    onToggleTrust,
    onPullOrigin
  })
  const trustEntry = (trusted: boolean, onToggleTrust = vi.fn()) =>
    buildRepositoryActions(handlers(onToggleTrust), false, trusted, 'hidden').find((action) => action.kind === 'item' && action.key === 'trust')

  it('Given an untrusted Project, When the menu is built, Then the entry offers to trust it', () => {
    expect(trustEntry(false)).toMatchObject({ kind: 'item', label: 'Trust this Project' })
  })

  it('Given a trusted Project, When the menu is built, Then the entry offers to untrust it', () => {
    expect(trustEntry(true)).toMatchObject({ kind: 'item', label: 'Untrust this Project' })
  })

  it('Given the entry is chosen, When selected, Then the toggle handler runs', () => {
    const onToggleTrust = vi.fn()
    const entry = trustEntry(false, onToggleTrust)
    if (entry?.kind === 'item') entry.onSelect()
    expect(onToggleTrust).toHaveBeenCalledTimes(1)
  })
})

describe('buildRepositoryActions pull entry', () => {
  const handlers = { onRename: vi.fn(), onColour: vi.fn(), onReport: vi.fn(), onRemove: vi.fn(), onToggleTrust: vi.fn(), onPullOrigin: vi.fn() }
  const keys = (pull: 'hidden' | 'idle' | 'running', github = true) =>
    buildRepositoryActions(handlers, github, false, pull).flatMap((action) => (action.kind === 'item' ? [action.key] : []))
  const pullEntry = (pull: 'idle' | 'running', onPullOrigin = vi.fn()) =>
    buildRepositoryActions({ ...handlers, onPullOrigin }, false, false, pull).find((action) => action.kind === 'item' && action.key === 'pull-origin')

  it('Given a Project with no origin, When the menu is built, Then there is no pull entry', () => {
    expect(keys('hidden')).not.toContain('pull-origin')
  })

  it('Given a Project with origin, When the menu is built, Then the pull entry sits after trust and before the GitHub report', () => {
    expect(keys('idle')).toEqual(['rename', 'colour', 'trust', 'pull-origin', 'report', 'remove'])
  })

  it('Given a Project with origin, When the menu is built, Then a separator closes the settings group and another sets Remove apart', () => {
    const kinds = buildRepositoryActions(handlers, true, false, 'idle').map((action) => (action.kind === 'item' ? action.key : '|'))
    expect(kinds).toEqual(['rename', 'colour', 'trust', '|', 'pull-origin', 'report', '|', 'remove'])
  })

  it('Given a Project with no remote actions, When the menu is built, Then only one separator precedes Remove', () => {
    const kinds = buildRepositoryActions(handlers, false, false, 'hidden').map((action) => (action.kind === 'item' ? action.key : '|'))
    expect(kinds).toEqual(['rename', 'colour', 'trust', '|', 'remove'])
  })

  it('Given an idle pull entry, When selected, Then the pull handler runs and the item is enabled', () => {
    const onPullOrigin = vi.fn()
    const entry = pullEntry('idle', onPullOrigin)
    if (entry?.kind !== 'item') throw new Error('missing pull entry')
    entry.onSelect()
    expect(onPullOrigin).toHaveBeenCalledTimes(1)
    expect(entry).toMatchObject({ label: 'Pull from origin' })
    expect(entry.disabled).toBeUndefined()
    expect(entry.busy).toBeUndefined()
  })

  it('Given a pull is running, When the menu is built, Then the entry is disabled with a reason and shows busy', () => {
    expect(pullEntry('running')).toMatchObject({ disabled: true, busy: true, reason: 'Pulling from origin…' })
  })
})

describe('toggleProjectTrust', () => {
  it('Given an untrusted Project, When toggled, Then setTrusted is called with true', async () => {
    await toggleProjectTrust({ id: 'a', name: 'App', trusted: false })
    expect(mocks.setTrusted).toHaveBeenCalledWith('a', true)
  })

  it('Given a trusted Project, When toggled, Then setTrusted is called with false', async () => {
    await toggleProjectTrust({ id: 'a', name: 'App', trusted: true })
    expect(mocks.setTrusted).toHaveBeenCalledWith('a', false)
  })

  it('Given a Project with no recorded decision, When toggled, Then it is trusted', async () => {
    await toggleProjectTrust({ id: 'a', name: 'App' })
    expect(mocks.setTrusted).toHaveBeenCalledWith('a', true)
  })

  it('Given the save fails, When toggled, Then the failure is shown with the Project name', async () => {
    mocks.setTrusted.mockResolvedValue('disk full')
    await toggleProjectTrust({ id: 'a', name: 'App', trusted: false })
    expect(mocks.notifyPersistentError).toHaveBeenCalledWith("Couldn't change trust for App: disk full")
  })

  it('Given the save succeeds, When toggled, Then nothing is reported', async () => {
    await toggleProjectTrust({ id: 'a', name: 'App', trusted: false })
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
  })
})
