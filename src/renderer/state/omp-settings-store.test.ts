// `environment: 'node'` has no real `window`; a minimal `window.refract.ompSettings` stub is installed
// on `globalThis`, as in `token-guard-store.test.ts`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Result } from '../../shared/ipc'
import type { OmpSettingsSnapshot } from '../../shared/ompSettings'
import { SAVED_VISIBLE_MS } from '../components/saveStatusView'
import { resetOmpSettingsStoreForTests, useOmpSettingsStore } from './omp-settings-store'

const KEY = 'task.eager'
const OTHER = 'memory.enabled'

function snapshot(value: boolean, overrides: Record<string, string | null> = {}): OmpSettingsSnapshot {
  return { rows: { [KEY]: { value, default: false, guarded: false }, [OTHER]: { value: true, default: true, guarded: false } }, projectOverrides: overrides, warnings: [] }
}

const ok = (value: OmpSettingsSnapshot): Result<OmpSettingsSnapshot> => ({ ok: true, value })
const fail = (message: string): Result<OmpSettingsSnapshot> => ({ ok: false, error: { code: 'invalid-argument', message } })

function stub(ompSettings: Record<string, unknown>) {
  ;(globalThis as unknown as { window: unknown }).window = { refract: { ompSettings } }
}

/** A call the test settles by hand, so completion order is the test's choice. */
// `Promise.withResolvers` is outside the project's TS lib target.
function deferred() {
  let resolve: (value: Result<OmpSettingsSnapshot>) => void = () => {}
  const promise = new Promise<Result<OmpSettingsSnapshot>>((res) => (resolve = res))
  return { promise, resolve }
}

const state = () => useOmpSettingsStore.getState()

beforeEach(() => {
  vi.useFakeTimers()
  resetOmpSettingsStoreForTests()
  useOmpSettingsStore.setState({ rows: {}, projectOverrides: {}, warnings: [], loaded: false, error: null, saves: {} })
})

afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  delete (globalThis as { window?: unknown }).window
})

describe('useOmpSettingsStore', () => {
  it('replaces the rows and overrides on a second load', async () => {
    stub({ get: vi.fn().mockResolvedValueOnce(ok(snapshot(false, { [KEY]: 'true' }))).mockResolvedValueOnce(ok(snapshot(true))) })
    await state().load('repo-1')
    expect(state().projectOverrides).toEqual({ [KEY]: 'true' })
    await state().load('repo-1')
    expect(state().rows[KEY]?.value).toBe(true)
    expect(state().projectOverrides).toEqual({})
  })

  it('leaves the stored value and puts the error on that key only when a write fails', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    stub({ set: vi.fn(async () => fail('config set failed')) })
    expect(await state().set(KEY, true)).toBe(false)
    expect(state().rows[KEY]?.value).toBe(false)
    expect(state().saves[KEY]).toEqual({ state: 'error', error: 'config set failed' })
    expect(state().saves[OTHER]).toBeUndefined()
  })

  it('keeps the last write warnings when a later write fails', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, warnings: ['could not refresh'], loaded: true })
    stub({ set: vi.fn(async () => fail('config set failed')) })
    await state().set(KEY, true)
    expect(state().warnings).toEqual(['could not refresh'])
  })

  it('holds the pending value as saving until the write lands, then adopts the snapshot', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    const call = deferred()
    stub({ set: vi.fn(() => call.promise) })
    const write = state().set(KEY, true)
    expect(state().saves[KEY]).toEqual({ state: 'saving', pendingValue: true })
    call.resolve(ok(snapshot(true)))
    expect(await write).toBe(true)
    expect(state().rows[KEY]?.value).toBe(true)
    expect(state().saves[KEY]).toEqual({ state: 'saved' })
  })

  it('clears Saved once it has been visible for SAVED_VISIBLE_MS', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    stub({ set: vi.fn(async () => ok(snapshot(true))) })
    await state().set(KEY, true)
    vi.advanceTimersByTime(SAVED_VISIBLE_MS - 1)
    expect(state().saves[KEY]).toEqual({ state: 'saved' })
    vi.advanceTimersByTime(1)
    expect(state().saves[KEY]).toBeUndefined()
  })

  it('writes with the Project the last load named, so the overrides survive the write', async () => {
    const set = vi.fn(async () => ok(snapshot(true, { [KEY]: 'false' })))
    stub({ get: vi.fn(async () => ok(snapshot(false))), set })
    await state().load('repo-1')
    await state().set(KEY, true)
    expect(set).toHaveBeenCalledWith(KEY, true, 'repo-1')
    expect(state().projectOverrides).toEqual({ [KEY]: 'false' })
  })

  it('shows the default as pending while a reset runs', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(true).rows, loaded: true })
    const call = deferred()
    stub({ reset: vi.fn(() => call.promise) })
    const write = state().reset(KEY)
    expect(state().saves[KEY]).toEqual({ state: 'saving', pendingValue: false })
    call.resolve(ok(snapshot(false)))
    await write
    expect(state().rows[KEY]?.value).toBe(false)
  })

  it('resets with the Project the last load named', async () => {
    const reset = vi.fn(async () => ok(snapshot(false)))
    stub({ get: vi.fn(async () => ok(snapshot(true))), reset })
    await state().load('repo-1')
    await state().reset(KEY)
    expect(reset).toHaveBeenCalledWith(KEY, 'repo-1')
  })

  it('keeps the value and shows the error when a reset fails', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(true).rows, loaded: true })
    stub({ reset: vi.fn(async () => fail('config reset failed')) })
    await state().reset(KEY)
    expect(state().rows[KEY]?.value).toBe(true)
    expect(state().saves[KEY]).toEqual({ state: 'error', error: 'config reset failed' })
  })

  it('records a write that throws as that key’s error', async () => {
    useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
    stub({
      set: vi.fn(async () => {
        throw new Error('bridge down')
      })
    })
    expect(await state().set(KEY, true)).toBe(false)
    expect(state().saves[KEY]).toEqual({ state: 'error', error: 'bridge down' })
  })

  describe('a failed load', () => {
    it('sets the error and stays unloaded when the read reports failure', async () => {
      stub({ get: vi.fn(async () => fail('omp missing')) })
      await state().load('repo-1')
      expect(state().error).toBe('omp missing')
      expect(state().loaded).toBe(false)
    })

    it('sets the error and stays unloaded when the read rejects', async () => {
      stub({ get: vi.fn().mockRejectedValue(new Error('bridge down')) })
      await state().load('repo-1')
      expect(state().error).toBe('bridge down')
      expect(state().loaded).toBe(false)
    })
  })

  describe('request ordering', () => {
    it('keeps the later write’s snapshot when an earlier write finishes after it', async () => {
      useOmpSettingsStore.setState({ rows: snapshot(false).rows, loaded: true })
      const a = deferred()
      const b = deferred()
      stub({ set: vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise) })
      const writeA = state().set(KEY, true)
      const writeB = state().set(KEY, false)
      b.resolve(ok(snapshot(false)))
      await writeB
      a.resolve(ok(snapshot(true)))
      await writeA
      expect(state().rows[KEY]?.value).toBe(false)
    })

    it('keeps the later load’s snapshot when an earlier load for another Project finishes after it', async () => {
      const project1 = deferred()
      const project2 = deferred()
      stub({ get: vi.fn((id: string) => (id === 'repo-1' ? project1.promise : project2.promise)) })
      const first = state().load('repo-1')
      const second = state().load('repo-2')
      project2.resolve(ok(snapshot(false, { [KEY]: 'false' })))
      await second
      project1.resolve(ok(snapshot(true, { [KEY]: 'true' })))
      await first
      expect(state().projectOverrides).toEqual({ [KEY]: 'false' })
      expect(state().rows[KEY]?.value).toBe(false)
    })

    it('ignores the failure of a load a later load has already replaced', async () => {
      const slow = deferred()
      stub({ get: vi.fn((id: string) => (id === 'repo-1' ? slow.promise : Promise.resolve(ok(snapshot(false))))) })
      const first = state().load('repo-1')
      await state().load('repo-2')
      slow.resolve(fail('stale failure'))
      await first
      expect(state().error).toBeNull()
      expect(state().loaded).toBe(true)
    })
  })
})
