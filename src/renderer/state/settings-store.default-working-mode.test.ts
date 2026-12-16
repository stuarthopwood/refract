import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setDefaultWorkingMode: set } } })
}

describe('settings-store setDefaultWorkingMode (#2826)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.mocked(notify).mockClear()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is unwritten by default, so the picker falls back to Director', () => {
    expect(DEFAULT_SETTINGS.defaultWorkingMode).toBeUndefined()
  })

  it('Given the backend accepts, When Plan is chosen, Then the returned settings are stored and the call carries the mode', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, defaultWorkingMode: 'plan' }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setDefaultWorkingMode('plan')).toBe(true)
    expect(set).toHaveBeenCalledWith('plan')
    expect(useSettingsStore.getState().settings.defaultWorkingMode).toBe('plan')
  })

  it('Given the backend refuses, When a mode is chosen, Then the setting is unchanged and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    expect(await useSettingsStore.getState().setDefaultWorkingMode('grill')).toBe(false)
    expect(useSettingsStore.getState().settings.defaultWorkingMode).toBeUndefined()
    expect(notify).toHaveBeenCalledWith(error)
  })
})
