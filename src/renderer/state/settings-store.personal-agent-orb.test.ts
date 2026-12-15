// #2061, #2512: the orb and character store actions forward their arguments, keep Rust's returned row on
// success, and leave the row alone and toast on failure.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'
import { notify } from './notify'

vi.mock('./notify', () => ({ notify: vi.fn() }))

function stubRefract(result: unknown) {
  const setPersonalAgentOrb = vi.fn(async () => result)
  const setPersonalAgentCharacter = vi.fn(async () => result)
  const setPersonalAgentCharacterId = vi.fn(async () => result)
  const setPersonalAgentCharacterPlacement = vi.fn(async () => result)
  const setPersonalAgentCharacterSize = vi.fn(async () => result)
  vi.stubGlobal('window', {
    refract: {
      settings: { setPersonalAgentOrb, setPersonalAgentCharacter, setPersonalAgentCharacterId, setPersonalAgentCharacterPlacement, setPersonalAgentCharacterSize }
    }
  })
  // Applying a settings row mirrors it onto the root element.
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  return { setPersonalAgentOrb, setPersonalAgentCharacter, setPersonalAgentCharacterId, setPersonalAgentCharacterPlacement, setPersonalAgentCharacterSize }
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
    expect(call.setPersonalAgentOrb).toHaveBeenCalledWith('row', false)
    expect(useSettingsStore.getState().settings.personalAgentOrbRow).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  })

  it('keeps the current settings and notifies on an error outcome', async () => {
    const error = { code: 'settings-write-failed', message: 'disk full' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentOrb('row', false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('calls the character bridge once and mirrors the returned row', async () => {
    const call = stubRefract({ ok: true, value: { ...DEFAULT_SETTINGS, personalAgentCharacter: false } })
    await useSettingsStore.getState().setPersonalAgentCharacter(false)
    expect(call.setPersonalAgentCharacter).toHaveBeenCalledExactlyOnceWith(false)
    expect(useSettingsStore.getState().settings.personalAgentCharacter).toBe(false)
  })

  it('notifies and keeps the row when the character write fails', async () => {
    const error = { code: 'settings-write-failed', message: 'disk full' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentCharacter(false)
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('forwards_the_character_id_once_and_mirrors_the_returned_row', async () => {
    const call = stubRefract({ ok: true, value: { ...DEFAULT_SETTINGS, personalAgentCharacterId: 'holo-1' } })
    await useSettingsStore.getState().setPersonalAgentCharacterId('holo-1')
    expect(call.setPersonalAgentCharacterId).toHaveBeenCalledExactlyOnceWith('holo-1')
    expect(useSettingsStore.getState().settings.personalAgentCharacterId).toBe('holo-1')
  })

  it('notifies_and_keeps_the_row_when_the_character_id_write_is_rejected', async () => {
    const error = { code: 'invalid-argument', message: 'unknown character' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentCharacterId('nobody')
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledWith(error)
  })

  it('forwards_the_placement_switch_once_and_mirrors_the_returned_row', async () => {
    const call = stubRefract({ ok: true, value: { ...DEFAULT_SETTINGS, personalAgentCharacterFooter: true } })
    await useSettingsStore.getState().setPersonalAgentCharacterPlacement('footer', true)
    expect(call.setPersonalAgentCharacterPlacement).toHaveBeenCalledExactlyOnceWith('footer', true)
    expect(useSettingsStore.getState().settings.personalAgentCharacterFooter).toBe(true)
  })

  it('forwards_the_size_once_and_mirrors_the_returned_row', async () => {
    const call = stubRefract({ ok: true, value: { ...DEFAULT_SETTINGS, personalAgentCharacterRowSize: 'large' } })
    await useSettingsStore.getState().setPersonalAgentCharacterSize('row', 'large')
    expect(call.setPersonalAgentCharacterSize).toHaveBeenCalledExactlyOnceWith('row', 'large')
    expect(useSettingsStore.getState().settings.personalAgentCharacterRowSize).toBe('large')
  })

  it('notifies_and_keeps_the_row_when_a_placement_or_size_write_is_rejected', async () => {
    const error = { code: 'invalid-argument', message: 'unknown placement' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setPersonalAgentCharacterPlacement('row', true)
    await useSettingsStore.getState().setPersonalAgentCharacterSize('footer', 'small')
    expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS)
    expect(notify).toHaveBeenCalledTimes(2)
  })
})
