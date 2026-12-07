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
  const trustEntry = (trusted: boolean, onToggleTrust = vi.fn()) => {
    const handlers = { onRename: vi.fn(), onColour: vi.fn(), onReport: vi.fn(), onRemove: vi.fn(), onToggleTrust }
    return buildRepositoryActions(handlers, false, trusted).find((action) => action.kind === 'item' && action.key === 'trust')
  }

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
