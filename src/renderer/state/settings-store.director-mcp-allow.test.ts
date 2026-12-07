import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

const set = vi.fn()

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setDirectorMcpAllow: set } } })
}

describe('settings-store setDirectorMcpAllow (FR-687)', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { documentElement: { dataset: {} } })
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is empty by default', () => {
    expect(DEFAULT_SETTINGS.directorMcpAllow ?? []).toEqual([])
  })

  it('Given the backend accepts, When a list is saved, Then the call carries it, the stored list is the saved one and no error returns', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, directorMcpAllow: ['mcp__a__b'] }
    stubRefract({ ok: true, value: next })
    expect(await useSettingsStore.getState().setDirectorMcpAllow(['mcp__a__b'])).toBeNull()
    expect(set).toHaveBeenCalledWith(['mcp__a__b'])
    expect(useSettingsStore.getState().settings.directorMcpAllow).toEqual(['mcp__a__b'])
  })

  it('Given the backend refuses, Then the refusal message returns for the field and the stored list is unchanged', async () => {
    stubRefract({ ok: false, error: { code: 'invalid-argument', message: 'too many names' } })
    expect(await useSettingsStore.getState().setDirectorMcpAllow(['mcp__a__b'])).toBe('too many names')
    expect(useSettingsStore.getState().settings.directorMcpAllow ?? []).toEqual([])
  })
})
