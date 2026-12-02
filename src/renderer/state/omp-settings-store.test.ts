// `environment: 'node'` has no real `window`; a minimal `window.refract.ompSettings` stub is installed
// on `globalThis`, as in `token-guard-store.test.ts`.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { OmpSettingsSnapshot } from '../../shared/ompSettings'
import { useOmpSettingsStore } from './omp-settings-store'

const KEY = 'task.eager'
const OTHER = 'memory.enabled'

function snapshot(value: boolean, overrides: Record<string, string | null> = {}): OmpSettingsSnapshot {
  return { rows: { [KEY]: { value, default: false, guarded: false }, [OTHER]: { value: true, default: true, guarded: false } }, projectOverrides: overrides, warnings: [] }
}

function stub(ompSettings: Record<string, unknown>) {
  ;(globalThis as unknown as { window: unknown }).window = { refract: { ompSettings } }
}

beforeEach(() => {
  useOmpSettingsStore.setState({ rows: {}, projectOverrides: {}, warnings: [], loaded: false, error: null, saves: {} })
})

describe('useOmpSettingsStore', () => {
  it('replaces the rows and overrides on a second load', async () => {
    stub({ get: vi.fn().mockResolvedValueOnce({ ok: true, value: snapshot(false, { [KEY]: 'true' }) }).mockResolvedValueOnce({ ok: true, value: snapshot(true) }) })
    await useOmpSettingsStore.getState().load('repo-1')
    expect(useOmpSettingsStore.getState().projectOverrides).toEqual({ [KEY]: 'true' })
    await useOmpSettingsStore.getState().load('repo-1')
    expect(useOmpSettingsStore.getState().rows[KEY]?.value).toBe(true)
    expect(useOmpSettingsStore.getState().projectOverrides).toEqual({})
  })

  it('leaves the stored value and puts the error on that key only when a write fails', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    stub({ set: vi.fn(async () => ({ ok: false, error: { code: 'invalid-argument', message: 'config set failed' } })) })
    expect(await useOmpSettingsStore.getState().set(KEY, true)).toBe(false)
    const { rows, saves } = useOmpSettingsStore.getState()
    expect(rows[KEY]?.value).toBe(false)
    expect(saves[KEY]).toEqual({ state: 'error', error: 'config set failed' })
    expect(saves[OTHER]).toBeUndefined()
  })

  it('holds the pending value as saving until the write lands, then adopts the snapshot', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    let resolve: (value: unknown) => void = () => {}
    stub({ set: vi.fn(() => new Promise((res) => (resolve = res))) })
    const write = useOmpSettingsStore.getState().set(KEY, true)
    expect(useOmpSettingsStore.getState().saves[KEY]).toEqual({ state: 'saving', pendingValue: true })
    resolve({ ok: true, value: snapshot(true) })
    expect(await write).toBe(true)
    expect(useOmpSettingsStore.getState().rows[KEY]?.value).toBe(true)
    expect(useOmpSettingsStore.getState().saves[KEY]).toEqual({ state: 'saved' })
  })

  it('writes with the Project the last load named, so the overrides survive the write', async () => {
    const set = vi.fn(async () => ({ ok: true, value: snapshot(true, { [KEY]: 'false' }) }))
    stub({ get: vi.fn(async () => ({ ok: true, value: snapshot(false) })), set })
    await useOmpSettingsStore.getState().load('repo-1')
    await useOmpSettingsStore.getState().set(KEY, true)
    expect(set).toHaveBeenCalledWith(KEY, true, 'repo-1')
    expect(useOmpSettingsStore.getState().projectOverrides).toEqual({ [KEY]: 'false' })
  })

  it('shows the default as pending while a reset runs', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(true).rows, loaded: true })
    let resolve: (value: unknown) => void = () => {}
    stub({ reset: vi.fn(() => new Promise((res) => (resolve = res))) })
    const write = useOmpSettingsStore.getState().reset(KEY)
    expect(useOmpSettingsStore.getState().saves[KEY]).toEqual({ state: 'saving', pendingValue: false })
    resolve({ ok: true, value: snapshot(false) })
    await write
    expect(useOmpSettingsStore.getState().rows[KEY]?.value).toBe(false)
  })
})
