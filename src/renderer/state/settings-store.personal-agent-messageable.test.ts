// #2510: the switch forwards the flag, keeps Rust's returned row on success, and leaves the row alone and toasts on failure.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'
import { notify } from './notify'

vi.mock('./notify', () => ({ notify: vi.fn() }))

function stubRefract(result: unknown) {
  const setPersonalAgentMessageable = vi.fn(async () => result)
  vi.stubGlobal('window', { refract: { settings: { setPersonalAgentMessageable } } })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  return setPersonalAgentMessageable
}

describe('settings-store setPersonalAgentMessageable (#2510)', () => {
  afterEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    vi.unstubAllGlobals()
    vi.mocked(notify).mockClear()
  })

  it('stores the settings row Rust returns on success', async () => {
    const call = stubRefract({ ok: true, value: { ...DEFAULT_SETTINGS, personalAgentMessageable: false } })
    await useSettingsStore.getState().setPersonalAgentMessageable(false)
    expect(call).toHaveBeenCalledWith(false)
    expect(useSettingsStore.getState().settings.personalAgentMessageable).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps the current settings and notifies on an error outcome', async () => {
    const error = { code: 'settings-write-failed', message: 'disk full' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentMessageable(false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
