import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../shared/model'
import { notify } from './notify'
import { DEFAULT_SETTINGS, useSettingsStore } from './settings-store'

vi.mock('./notify', () => ({ notify: vi.fn() }))

const set = vi.fn()
const noop = (): void => {}

// Settings changes re-apply appearance to the document root.
function stubDocument(): void {
  vi.stubGlobal('document', { documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
}

function stubRefract(result: unknown): void {
  set.mockReset().mockResolvedValue(result)
  vi.stubGlobal('window', { refract: { settings: { setChecklistShowCompleted: set } } })
}

describe('settings-store setChecklistShowCompleted', () => {
  beforeEach(() => {
    vi.mocked(notify).mockClear()
    stubDocument()
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.checklistShowCompleted).toBe(false)
  })

  it('Given the backend accepts, When switched on, Then it is stored and the call carries the value', async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, checklistShowCompleted: true }
    stubRefract({ ok: true, value: next })
    await useSettingsStore.getState().setChecklistShowCompleted(true)
    expect(set).toHaveBeenCalledWith(true)
    expect(useSettingsStore.getState().settings.checklistShowCompleted).toBe(true)
  })

  it('Given the backend refuses, When switched on, Then it stays off and an error toast shows', async () => {
    const error = { code: 'invalid-argument', message: 'nope' }
    stubRefract({ ok: false, error })
    await useSettingsStore.getState().setChecklistShowCompleted(true)
    expect(useSettingsStore.getState().settings.checklistShowCompleted).toBe(false)
    expect(notify).toHaveBeenCalledWith(error)
  })
})
