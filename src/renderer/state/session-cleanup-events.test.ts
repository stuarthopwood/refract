import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupSummary } from '../../shared/session-cleanup'
import { handleSessionCleanupSummary } from './session-cleanup-events'
import { useSessionCleanupStore } from './session-cleanup-store'

const { notifyQuiet, refresh } = vi.hoisted(() => ({ notifyQuiet: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./notify', () => ({ notifyQuiet }))
vi.mock('./sessions-store', () => ({ useSessionsStore: { getState: () => ({ refresh }) } }))
const summary = (over: Partial<CleanupSummary> = {}): CleanupSummary => ({ finishedAt: '2026-11-29T10:00:00Z', trigger: 'schedule', archived: 0, deleted: 0, freedBytes: null, readyToDelete: 0, skipped: [], failed: [], ...over })

beforeEach(() => {
  notifyQuiet.mockClear()
  refresh.mockClear()
  useSessionCleanupStore.setState({ last: null, loaded: false })
})

describe('handleSessionCleanupSummary', () => {
  it('should show one quiet notice for a run that archived sessions', () => {
    handleSessionCleanupSummary(summary({ archived: 3 }))
    expect(notifyQuiet).toHaveBeenCalledOnce()
    expect(notifyQuiet).toHaveBeenCalledWith('Archived 3 Sessions whose pull requests merged.')
  })

  it('should show a notice for a run that deleted, or only found sessions ready to delete', () => {
    handleSessionCleanupSummary(summary({ deleted: 2, freedBytes: 1.4 * 1024 ** 3 }))
    handleSessionCleanupSummary(summary({ readyToDelete: 3 }))
    expect(notifyQuiet.mock.calls.map(([text]) => text)).toEqual(['Deleted 2 archived Sessions. Freed 1.4 GB.', '3 archived Sessions are ready to delete.'])
  })

  it('should show no notice for a summary with nothing to report', () => {
    handleSessionCleanupSummary(summary())
    expect(notifyQuiet).not.toHaveBeenCalled()
  })

  it('should replace the Last cleanup copy and refresh the Session list even when quiet', () => {
    const quiet = summary({ trigger: 'manual' })
    handleSessionCleanupSummary(quiet)
    expect(useSessionCleanupStore.getState()).toMatchObject({ last: quiet, loaded: true })
    expect(refresh).toHaveBeenCalledOnce()
  })
})
