// The one place a trust decision is saved: a failed save is shown, never silent (FR-616).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ setTrusted: vi.fn(), notifyPersistentError: vi.fn() }))

vi.mock('@/state', () => ({
  useRepositoriesStore: { getState: () => ({ setTrusted: mocks.setTrusted }) },
  notifyPersistentError: mocks.notifyPersistentError
}))

import { saveProjectTrust } from './save-project-trust'

beforeEach(() => {
  mocks.setTrusted.mockReset()
  mocks.notifyPersistentError.mockReset()
})

describe('saveProjectTrust', () => {
  it('Given the save succeeds, When a Project is trusted, Then it resolves true and shows nothing', async () => {
    mocks.setTrusted.mockResolvedValue(null)
    await expect(saveProjectTrust('a', true, "Couldn't trust App")).resolves.toBe(true)
    expect(mocks.setTrusted).toHaveBeenCalledExactlyOnceWith('a', true)
    expect(mocks.notifyPersistentError).not.toHaveBeenCalled()
  })

  it('Given the save succeeds, When a Project is untrusted, Then the decision passed on is false', async () => {
    mocks.setTrusted.mockResolvedValue(null)
    await saveProjectTrust('a', false, 'x')
    expect(mocks.setTrusted).toHaveBeenCalledExactlyOnceWith('a', false)
  })

  it('Given the save fails, When a Project is trusted, Then it resolves false and shows the message with the reason', async () => {
    mocks.setTrusted.mockResolvedValue('disk full')
    await expect(saveProjectTrust('a', true, "Couldn't trust App")).resolves.toBe(false)
    expect(mocks.notifyPersistentError).toHaveBeenCalledExactlyOnceWith("Couldn't trust App: disk full")
  })
})
