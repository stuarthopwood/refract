import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setUseManagers: set } } })
}

describe('settings-store setUseManagers (#2673)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.mocked(notify).mockClear()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is on by default', () => {
    expect(DEFAULT_SETTINGS.useManagers).toBe(true)
  })

  it('Given the backend accepts, When switched off, Then it is stored and the call carries the value', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, useManagers: false }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setUseManagers(false)).toBe(true)
    expect(set).toHaveBeenCalledWith(false)
    expect(useSettingsStore.getState().settings.useManagers).toBe(false)
  })

  it('Given the backend refuses, When switched off, Then the setting stays on and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    expect(await useSettingsStore.getState().setUseManagers(false)).toBe(false)
    expect(useSettingsStore.getState().settings.useManagers).toBe(true)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
