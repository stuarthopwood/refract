import { describe, expect, it } from 'vitest'
import type { CleanupPlan, CleanupSummary } from '../../../shared/session-cleanup'
import { CLOSED, cleanupDialogReducer, type CleanupDialogState } from './session-cleanup-dialog-state'

const plan: CleanupPlan = { generatedAt: 'now', archive: [], delete: [], skipped: [], deleteCapped: 0 }
const summary: CleanupSummary = { finishedAt: 'now', trigger: 'manual', archived: 1, deleted: 0, freedBytes: null, readyToDelete: 0, skipped: [], failed: [] }
const ready: CleanupDialogState = { phase: 'ready', plan, unticked: [], error: null }

describe('cleanupDialogReducer', () => {
  it('should move from closed to loading to ready with every row ticked', () => {
    const loading = cleanupDialogReducer(CLOSED, { type: 'open' })
    expect(loading).toEqual({ phase: 'loading' })
    expect(cleanupDialogReducer(loading, { type: 'loaded', plan })).toEqual(ready)
  })

  it('should land on an error with the message when the listing fails', () => {
    expect(cleanupDialogReducer({ phase: 'loading' }, { type: 'load-failed', message: 'gh is signed out' })).toEqual({ phase: 'error', message: 'gh is signed out' })
  })

  it('should ignore a listing that arrives after the dialog closed', () => {
    expect(cleanupDialogReducer(CLOSED, { type: 'loaded', plan })).toBe(CLOSED)
  })

  it('should untick and re-tick a row', () => {
    const once = cleanupDialogReducer(ready, { type: 'toggle', id: 'a1' })
    expect(once).toMatchObject({ unticked: ['a1'] })
    expect(cleanupDialogReducer(once, { type: 'toggle', id: 'a1' })).toMatchObject({ unticked: [] })
  })

  it('should not toggle rows while running', () => {
    const running = cleanupDialogReducer(ready, { type: 'run' })
    expect(cleanupDialogReducer(running, { type: 'toggle', id: 'a1' })).toBe(running)
  })

  it('should return to ready with the error text when a run fails, keeping the unticked rows', () => {
    const running = cleanupDialogReducer({ ...ready, unticked: ['a1'] } as CleanupDialogState, { type: 'run' })
    expect(cleanupDialogReducer(running, { type: 'run-failed', message: 'A cleanup is already running.' })).toEqual({
      phase: 'ready',
      plan,
      unticked: ['a1'],
      error: 'A cleanup is already running.'
    })
  })

  it('should finish with the summary and close from any phase', () => {
    const running = cleanupDialogReducer(ready, { type: 'run' })
    const done = cleanupDialogReducer(running, { type: 'ran', summary })
    expect(done).toEqual({ phase: 'done', summary })
    expect(cleanupDialogReducer(done, { type: 'close' })).toBe(CLOSED)
    expect(cleanupDialogReducer(running, { type: 'close' })).toBe(CLOSED)
  })

  it('should not run twice', () => {
    const running = cleanupDialogReducer(ready, { type: 'run' })
    expect(cleanupDialogReducer(running, { type: 'run' })).toBe(running)
  })
})
