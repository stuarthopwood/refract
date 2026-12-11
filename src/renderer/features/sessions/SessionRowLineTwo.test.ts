// #2152: the My Agent row has no branch to show, so its line 2 is empty and the row drops to one line; Project rows keep theirs.
import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '../../../shared/ipc'
import { lineTwoKind, rollUpReplacesLineTwo, rowKeepsTwoLines } from './SessionRowLineTwo'

function session(over: Partial<SessionSummary> = {}): SessionSummary {
  return {
    kind: 'personal',
    id: 's1',
    name: 'My Agent',
    repositoryId: null,
    branch: null,
    baseBranch: null,
    worktreePath: null,
    sessionDir: null,
    currentConversation: null,
    lastMessageCount: null,
    createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z',
    archivedAt: null,
    status: 'idle',
    unread: false,
    launchedMode: 'ask',
    pendingMode: null,
    ...over
  } as SessionSummary
}

const kind = (over: Partial<SessionSummary> = {}, opts: { activity?: string | null; deleting?: boolean; parent?: boolean } = {}) =>
  lineTwoKind(session(over), opts.activity ?? null, opts.deleting ?? false, opts.parent ?? false)

describe('lineTwoKind', () => {
  it('collapses an idle Session with no branch to one line', () => {
    expect(kind()).toBe('none')
    expect(rowKeepsTwoLines('none', false)).toBe(false)
  })

  it('keeps the branch line for a Session that has a branch', () => {
    expect(kind({ branch: 'feat/x' })).toBe('branch')
    expect(rowKeepsTwoLines('branch', false)).toBe(true)
  })

  it('keeps the line of a branchless tree parent, which carries the child count', () => {
    expect(kind({}, { parent: true })).toBe('branch')
  })

  it('keeps the branch line for a branchless row that has a metadata rail', () => {
    const withRail = (over: Partial<SessionSummary> = {}) => lineTwoKind(session(over), null, false, false, null, true)
    expect(withRail()).toBe('branch')
    expect(rowKeepsTwoLines(withRail(), false)).toBe(true)
  })

  it('lets the activity, error, progress, delete and archived lines outrank the rail', () => {
    const withRail = (over: Partial<SessionSummary>, activity: string | null = null, deleting = false) => lineTwoKind(session(over), activity, deleting, false, null, true)
    expect(withRail({ status: 'working' }, 'Reading files')).toBe('activity')
    expect(withRail({ status: 'stopped', terminatedUnexpectedly: true } as Partial<SessionSummary>)).toBe('terminated')
    expect(withRail({ startProgress: { kind: 'queued' } } as Partial<SessionSummary>)).toBe('start-progress')
    expect(withRail({}, null, true)).toBe('deleting')
    expect(withRail({ archivedAt: '2026-01-02T00:00:00Z' })).toBe('archived')
    expect(lineTwoKind(session(), null, true, false, ['worktree'], true)).toBe('delete-incomplete')
  })

  it('keeps two lines while deleting, starting, terminated or archived', () => {
    expect(kind({}, { deleting: true })).toBe('deleting')
    expect(kind({ startProgress: { kind: 'queued' } } as Partial<SessionSummary>)).toBe('start-progress')
    expect(kind({ status: 'stopped', terminatedUnexpectedly: true } as Partial<SessionSummary>)).toBe('terminated')
    expect(kind({ archivedAt: '2026-01-02T00:00:00Z' })).toBe('archived')
  })

  it('shows Delete incomplete ahead of deleting, because the marked row is listed as deleting too', () => {
    const withResidue = lineTwoKind(session(), null, true, false, ['worktree'])
    expect(withResidue).toBe('delete-incomplete')
    expect(rowKeepsTwoLines(withResidue, false)).toBe(true)
    expect(lineTwoKind(session(), null, true, false, [])).toBe('deleting')
    expect(lineTwoKind(session(), null, true, false, null)).toBe('deleting')
  })

  it('shows Delete incomplete on an archived, needs-you or working row that also carries residue', () => {
    const archived = session({ archivedAt: '2026-01-02T00:00:00Z' })
    const needsYou = session({ status: 'needs-you' })
    const working = session({ status: 'working' })
    expect(lineTwoKind(archived, null, false, false, ['branch'])).toBe('delete-incomplete')
    expect(lineTwoKind(needsYou, 'Approve edit', false, false, ['held'])).toBe('delete-incomplete')
    expect(lineTwoKind(working, 'Reading files', false, false, ['needs-confirm'])).toBe('delete-incomplete')
  })

  it('keeps two lines for live activity on a working or needs-you row', () => {
    expect(kind({ status: 'working' }, { activity: 'Reading files' })).toBe('activity')
    expect(kind({ status: 'needs-you' }, { activity: 'Approve edit' })).toBe('activity')
  })

  it('collapses a working row that has no activity text yet', () => {
    expect(kind({ status: 'working' })).toBe('none')
  })

  it('keeps the two-line height when a from line is drawn', () => {
    expect(rowKeepsTwoLines('none', true)).toBe(true)
  })

  it('keeps line two for a branchless Project Session, so only the Personal Agent row collapses (#2152)', () => {
    expect(kind({ kind: 'project' })).toBe('branch')
    expect(rowKeepsTwoLines('branch', false)).toBe(true)
    expect(kind({ kind: 'project', branch: 'feat/x' })).toBe('branch')
  })

  it('does not flag a stopped row as terminated when its stop reason is worktree-missing or start-failed', () => {
    for (const stopReason of ['worktree-missing', 'start-failed']) {
      const stopped = { status: 'stopped', terminatedUnexpectedly: true, stopReason } as Partial<SessionSummary>
      expect(kind(stopped)).toBe('none')
    }
  })

  it('flags terminated only for a stopped row that died unexpectedly', () => {
    expect(kind({ status: 'idle', terminatedUnexpectedly: true } as Partial<SessionSummary>)).toBe('none')
    expect(kind({ status: 'stopped', terminatedUnexpectedly: false } as Partial<SessionSummary>)).toBe('none')
  })

  it('ignores activity text on an idle row', () => {
    expect(kind({ status: 'idle' }, { activity: 'Reading files' })).toBe('none')
  })

  it('ranks deleting above start progress and activity', () => {
    const starting = { startProgress: { kind: 'queued' }, status: 'working' } as Partial<SessionSummary>
    expect(kind(starting, { deleting: true, activity: 'Reading files' })).toBe('deleting')
    expect(kind(starting, { activity: 'Reading files' })).toBe('start-progress')
  })
})

describe('rollUpReplacesLineTwo', () => {
  it('lets a collapsed parent roll-up replace only the activity and branch lines', () => {
    expect((['activity', 'branch'] as const).map(rollUpReplacesLineTwo)).toEqual([true, true])
  })

  it('leaves the error, progress, delete and archived lines in place', () => {
    const kept = ['terminated', 'delete-incomplete', 'deleting', 'start-progress', 'archived', 'none'] as const
    expect(kept.map(rollUpReplacesLineTwo)).toEqual(kept.map(() => false))
  })
})
