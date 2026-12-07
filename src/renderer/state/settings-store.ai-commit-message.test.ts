import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setAiCommitMessage: set } } })
}

describe('settings-store setAiCommitMessage', () => {
  beforeEach(() => {
    // The store's subscribers write root attributes on every settings change.
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.mocked(notify).mockClear()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.aiCommitMessage === true).toBe(false)
  })

  it('Given the backend accepts, When switched on, Then the returned settings replace the store row', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, aiCommitMessage: true }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setAiCommitMessage(true)).toBe(true)
    expect(set).toHaveBeenCalledWith(true)
    expect(useSettingsStore.getState().settings.aiCommitMessage).toBe(true)
  })

  it('Given the backend refuses, When switched on, Then the setting stays and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    expect(await useSettingsStore.getState().setAiCommitMessage(true)).toBe(false)
    expect(useSettingsStore.getState().settings.aiCommitMessage === true).toBe(false)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
