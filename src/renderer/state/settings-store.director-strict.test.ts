import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setDirectorStrict: set } } })
}

describe('settings-store setDirectorStrict (#2672)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.mocked(notify).mockClear()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.directorStrict === true).toBe(false)
  })

  it('Given the backend accepts, When switched on, Then it is stored and the call carries the value', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, directorStrict: true }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setDirectorStrict(true)).toBe(true)
    expect(set).toHaveBeenCalledWith(true)
    expect(useSettingsStore.getState().settings.directorStrict).toBe(true)
  })

  it('Given the backend refuses, When switched on, Then the setting stays off and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    expect(await useSettingsStore.getState().setDirectorStrict(true)).toBe(false)
    expect(useSettingsStore.getState().settings.directorStrict === true).toBe(false)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
