import { describe, expect, it } from 'vitest'
import type { CleanupPlan, CleanupSkipReason, CleanupSummary } from '../../../shared/session-cleanup'
import {
  ARCHIVE_PERIOD_DAYS,
  DELETE_PERIOD_DAYS,
  SKIP_REASON_LABELS,
  cleanupErrorText,
  deleteCappedNote,
  describePlan,
  lastCleanupDetails,
  lastCleanupLine,
  periodChange,
  periodLabel,
  periodToValue,
  planRows,
  summaryNotice,
  valueToPeriod
} from './session-cleanup-model'

const archiveRow = (n: number) => ({ sessionId: `a${n}`, title: `Archive ${n}`, branch: `feat/a${n}`, prNumber: n, prMergedAt: '2026-11-01T00:00:00Z', lastActivityAt: '2026-11-02T00:00:00Z' })
const deleteRow = (n: number) => ({ sessionId: `d${n}`, title: `Delete ${n}`, branch: `feat/d${n}`, archivedAt: '2026-10-01T00:00:00Z' })
const plan = (over: Partial<CleanupPlan> = {}): CleanupPlan => ({ generatedAt: '2026-11-29T00:00:00Z', archive: [], delete: [], skipped: [], deleteCapped: 0, ...over })
const summary = (over: Partial<CleanupSummary> = {}): CleanupSummary => ({
  finishedAt: '2026-11-29T10:00:00Z',
  trigger: 'manual',
  archived: 0,
  deleted: 0,
  freedBytes: null,
  readyToDelete: 0,
  skipped: [],
  failed: [],
  ...over
})

describe('period choices', () => {
  it('should label Never, one day and several days', () => {
    expect(periodLabel(null)).toBe('Never')
    expect(periodLabel(1)).toBe('1 day')
    expect(periodLabel(7)).toBe('7 days')
  })

  it('should offer Never first in both lists and round-trip every value through the select', () => {
    expect(ARCHIVE_PERIOD_DAYS[0]).toBeNull()
    expect(DELETE_PERIOD_DAYS[0]).toBeNull()
    for (const days of [...ARCHIVE_PERIOD_DAYS, ...DELETE_PERIOD_DAYS]) expect(valueToPeriod(periodToValue(days))).toBe(days)
  })

  it('should change only the chosen field and keep the other as stored', () => {
    const current = { archiveAfterDays: 7, deleteAfterDays: 30 }
    expect(periodChange(current, 'archiveAfterDays', 1)).toEqual({ archiveAfterDays: 1, deleteAfterDays: 30 })
    expect(periodChange(current, 'deleteAfterDays', null)).toEqual({ archiveAfterDays: 7, deleteAfterDays: null })
  })
})

describe('skip reasons', () => {
  it('should give every one of the eleven reasons a non-empty plain-text label', () => {
    const reasons: CleanupSkipReason[] = ['personal', 'deleting', 'running', 'needs-you', 'open-in-pane', 'has-children', 'pr-unavailable', 'uncommitted', 'unpushed', 'holder', 'failed']
    expect(Object.keys(SKIP_REASON_LABELS).sort()).toEqual([...reasons].sort())
    for (const reason of reasons) expect(SKIP_REASON_LABELS[reason].length).toBeGreaterThan(0)
  })
})

describe('planRows', () => {
  it('should list archives first, then deletions, with a date label for each', () => {
    const rows = planRows(plan({ archive: [archiveRow(1)], delete: [deleteRow(1)] }), (iso) => iso.slice(0, 10))
    expect(rows.map((row) => [row.action, row.id, row.dateLabel])).toEqual([
      ['archive', 'a1', 'PR #1 merged 2026-11-01'],
      ['delete', 'd1', 'Archived 2026-10-01']
    ])
  })
})

describe('describePlan', () => {
  it('should count the exact archive, delete and skipped rows and name them on the confirm button', () => {
    const described = describePlan(plan({ archive: [archiveRow(1), archiveRow(2)], delete: [deleteRow(1)], skipped: [{ sessionId: 's', title: 'S', action: 'delete', reason: 'unpushed' }] }))
    expect(described).toMatchObject({ archive: 2, delete: 1, skipped: 1, confirmLabel: 'Archive 2 and delete 1' })
    expect(described.announcement).toBe('2 sessions to archive, 1 session to delete, 1 skipped.')
  })

  it('should drop unticked ids from the counts and from the ids a run sends', () => {
    const described = describePlan(plan({ archive: [archiveRow(1), archiveRow(2)], delete: [deleteRow(1)] }), ['a1', 'd1'])
    expect(described.archiveIds).toEqual(['a2'])
    expect(described.deleteIds).toEqual([])
    expect(described.confirmLabel).toBe('Archive 1')
  })

  it('should name a delete-only plan and say nothing is selected when everything is unticked', () => {
    expect(describePlan(plan({ delete: [deleteRow(1)] })).confirmLabel).toBe('Delete 1')
    expect(describePlan(plan({ archive: [archiveRow(1)] }), ['a1']).confirmLabel).toBe('Nothing selected')
  })

  it('should announce an empty plan as nothing to clean up', () => {
    expect(describePlan(plan()).announcement).toBe('Nothing to clean up.')
  })

  it('should send at most 200 ids per list, which is the most main accepts', () => {
    const many = Array.from({ length: 250 }, (_, n) => archiveRow(n))
    expect(describePlan(plan({ archive: many })).archiveIds).toHaveLength(200)
  })
})

describe('deleteCappedNote', () => {
  it('should be null when nothing was held back and pluralise when some were', () => {
    expect(deleteCappedNote(plan())).toBeNull()
    expect(deleteCappedNote(plan({ deleteCapped: 1 }))).toContain('1 more archived session is ready')
    expect(deleteCappedNote(plan({ deleteCapped: 4 }))).toContain('4 more archived sessions are ready')
  })
})

describe('summaryNotice', () => {
  it('should word archives with correct singular and plural', () => {
    expect(summaryNotice(summary({ archived: 1 }))).toBe('Archived 1 session whose pull request merged')
    expect(summaryNotice(summary({ archived: 3 }))).toBe('Archived 3 sessions whose pull requests merged')
  })

  it('should claim freed space only when it was measured', () => {
    expect(summaryNotice(summary({ deleted: 2, freedBytes: 1.4 * 1024 ** 3 }))).toBe('Deleted 2 archived sessions, freed 1.4 GB')
    expect(summaryNotice(summary({ deleted: 1, freedBytes: null }))).toBe('Deleted 1 archived session')
  })

  it('should announce sessions that are ready to delete', () => {
    expect(summaryNotice(summary({ readyToDelete: 3 }))).toBe('3 archived sessions are ready to delete')
    expect(summaryNotice(summary({ readyToDelete: 1 }))).toBe('1 archived session is ready to delete')
  })

  it('should join several outcomes and report failures', () => {
    const text = summaryNotice(summary({ archived: 1, failed: [{ sessionId: 'x', title: 'X', message: 'boom' }] }))
    expect(text).toBe('Archived 1 session whose pull request merged. 1 session could not be cleaned up')
  })

  it('should be null for a run with nothing to report', () => {
    expect(summaryNotice(summary())).toBeNull()
    expect(summaryNotice(summary({ skipped: [{ sessionId: 's', title: 'S', action: 'archive', reason: 'running' }] }))).toBeNull()
  })
})

describe('lastCleanupLine', () => {
  const when = () => 'today'

  it('should say none yet before the first run', () => {
    expect(lastCleanupLine(null)).toBe('Last cleanup: none yet.')
  })

  it('should list what the run did and skipped', () => {
    const line = lastCleanupLine(summary({ archived: 2, deleted: 1, freedBytes: 2048, skipped: [{ sessionId: 's', title: 'S', action: 'delete', reason: 'uncommitted' }] }), when)
    expect(line).toBe('Last cleanup, today: archived 2, deleted 1, freed 2.0 KB, 1 skipped.')
  })

  it('should not claim space when the size was unreadable, and should say when there was nothing to do', () => {
    expect(lastCleanupLine(summary({ deleted: 1 }), when)).toBe('Last cleanup, today: deleted 1.')
    expect(lastCleanupLine(summary(), when)).toBe('Last cleanup, today: nothing to do.')
  })
})

describe('lastCleanupDetails', () => {
  it('should give one text line per skipped and failed session', () => {
    const lines = lastCleanupDetails(summary({ skipped: [{ sessionId: 's', title: 'Sess', action: 'delete', reason: 'unpushed' }], failed: [{ sessionId: 'f', title: 'Fail', message: 'locked' }] }))
    expect(lines).toEqual([`Sess: ${SKIP_REASON_LABELS.unpushed}`, 'Fail: locked'])
    expect(lastCleanupDetails(null)).toEqual([])
  })
})

describe('cleanupErrorText', () => {
  it('should show cleanup-running as a plain sentence and keep other messages', () => {
    expect(cleanupErrorText({ code: 'cleanup-running', message: 'busy' })).toBe('A cleanup is already running. Try again when it finishes.')
    expect(cleanupErrorText({ code: 'unknown', message: 'gh is signed out' } as never)).toBe('gh is signed out')
  })
})
