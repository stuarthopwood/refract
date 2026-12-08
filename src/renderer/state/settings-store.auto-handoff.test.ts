import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setAutoHandoff: set } } })
}

describe('settings-store setAutoHandoff (#2670, FR-001)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    vi.mocked(notify).mockClear()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is on by default', () => {
    expect(DEFAULT_SETTINGS.autoHandoff !== false).toBe(true)
  })

  it('Given the backend accepts, When switched off, Then it is stored and the call carries the value', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, autoHandoff: false }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setAutoHandoff(false)).toBe(true)
    expect(set).toHaveBeenCalledWith(false)
    expect(useSettingsStore.getState().settings.autoHandoff).toBe(false)
  })

  it('Given the backend refuses, When switched off, Then the setting stays on and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    expect(await useSettingsStore.getState().setAutoHandoff(false)).toBe(false)
    expect(useSettingsStore.getState().settings.autoHandoff !== false).toBe(true)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
