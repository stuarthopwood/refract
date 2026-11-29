import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'
import { notify } from './notify'

// The failure path toasts; the real notify needs a DOM.
vi.mock('./notify', () => ({ notify: vi.fn() }))

const stored = { ...DEFAULT_SETTINGS, sessionCleanup: { archiveAfterDays: 7, deleteAfterDays: 30 } }

describe('settings-store setSessionCleanup', () => {
  beforeEach(() => {
    vi.mocked(notify).mockClear()
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('should store the settings main returns and resolve true', async () => {
    const setSessionCleanup = vi.fn(async () => ({ ok: true, value: stored }))
    vi.stubGlobal('window', { refract: { settings: { setSessionCleanup } } })
    await expect(useSettingsStore.getState().setSessionCleanup(stored.sessionCleanup)).resolves.toBe(true)
    expect(setSessionCleanup).toHaveBeenCalledWith(stored.sessionCleanup)
    expect(useSettingsStore.getState().settings.sessionCleanup).toEqual(stored.sessionCleanup)
  })

  it('should keep the stored settings, toast and resolve false when main rejects the period', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    vi.stubGlobal('window', { refract: { settings: { setSessionCleanup: vi.fn(async () => ({ ok: false, error })) } } })
    await expect(useSettingsStore.getState().setSessionCleanup({ archiveAfterDays: 7, deleteAfterDays: 5 })).resolves.toBe(false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
