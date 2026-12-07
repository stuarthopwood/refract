import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupSummary } from '../../shared/session-cleanup'
import { isCleanupSummary, useSessionCleanupStore } from './session-cleanup-store'

const summary = (finishedAt: string): CleanupSummary => ({ finishedAt, trigger: 'manual', archived: 1, deleted: 0, freedBytes: null, readyToDelete: 0, skipped: [], failed: [] })

function stubCleanupLast(cleanupLast: () => Promise<unknown>): void {
  vi.stubGlobal('window', { refract: { sessions: { cleanupLast } } })
}

describe('session-cleanup-store', () => {
  beforeEach(() => useSessionCleanupStore.setState({ last: null, loaded: false }))
  afterEach(() => vi.unstubAllGlobals())

  it('should store the loaded summary and mark the store loaded', async () => {
    stubCleanupLast(async () => ({ ok: true, value: summary('stored') }))
    await useSessionCleanupStore.getState().load()
    expect(useSessionCleanupStore.getState().last?.finishedAt).toBe('stored')
    expect(useSessionCleanupStore.getState().loaded).toBe(true)
  })

  it('should keep a summary event that arrived while load was in flight', async () => {
    let resolve: (value: unknown) => void = () => undefined
    stubCleanupLast(() => new Promise((done) => { resolve = done }))
    const loading = useSessionCleanupStore.getState().load()
    useSessionCleanupStore.getState().setLast(summary('newer'))
    resolve({ ok: true, value: summary('older') })
    await loading
    expect(useSessionCleanupStore.getState().last?.finishedAt).toBe('newer')
  })

  it('should stay unloaded when the load fails, so the line does not claim none yet', async () => {
    stubCleanupLast(async () => ({ ok: false, error: { code: 'internal', message: 'no' } }))
    await useSessionCleanupStore.getState().load()
    expect(useSessionCleanupStore.getState()).toMatchObject({ last: null, loaded: false })
  })

  it('should drop a malformed stored record but still mark the store loaded', async () => {
    stubCleanupLast(async () => ({ ok: true, value: { finishedAt: 5 } }))
    await useSessionCleanupStore.getState().load()
    expect(useSessionCleanupStore.getState()).toMatchObject({ last: null, loaded: true })
  })

  it('should accept a complete summary and reject wrong shapes', () => {
    expect(isCleanupSummary(summary('x'))).toBe(true)
    expect(isCleanupSummary({ ...summary('x'), freedBytes: 12 })).toBe(true)
    expect(isCleanupSummary(null)).toBe(false)
    expect(isCleanupSummary({ ...summary('x'), skipped: 'none' })).toBe(false)
    expect(isCleanupSummary({ ...summary('x'), trigger: 'other' })).toBe(false)
  })
})
