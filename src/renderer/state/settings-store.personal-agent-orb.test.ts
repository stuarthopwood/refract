// #2061: the store action forwards the placement and flag, keeps Rust's returned row on success, and
// leaves the row alone and toasts on failure.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'
import { notify } from './notify'

vi.mock('./notify', () => ({ notify: vi.fn() }))

function stubRefract(result: unknown) {
  const setPersonalAgentOrb = vi.fn(async () => result)
  vi.stubGlobal('window', { refract: { settings: { setPersonalAgentOrb } } })
  // Applying a settings row mirrors it onto the root element.
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  return setPersonalAgentOrb
}

describe('settings-store setPersonalAgentOrb (#2061)', () => {
  afterEach(() => {
    // Resetting re-applies the row to the stubbed document, so the stubs go last.
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    vi.unstubAllGlobals()
    vi.mocked(notify).mockClear()
  })

  it('stores the settings row Rust returns on success', async () => {
    const saved = { ...DEFAULT_SETTINGS, personalAgentOrbRow: false }
    const call = stubRefract({ ok: true, value: saved })
    await useSettingsStore.getState().setPersonalAgentOrb('row', false)
    expect(call).toHaveBeenCalledWith('row', false)
    expect(useSettingsStore.getState().settings.personalAgentOrbRow).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps the current settings and notifies on an error outcome', async () => {
    const error = { code: 'settings-write-failed', message: 'disk full' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentOrb('chat', false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
