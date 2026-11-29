// #2152: the My Agent row has no branch to show, so its line 2 is empty and the row drops to one line.
import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '../../../shared/ipc'
import { lineTwoKind, rowKeepsTwoLines } from './SessionRowLineTwo'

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

  it('keeps two lines while deleting, starting, terminated or archived', () => {
    expect(kind({}, { deleting: true })).toBe('deleting')
    expect(kind({ startProgress: { kind: 'queued' } } as Partial<SessionSummary>)).toBe('start-progress')
    expect(kind({ status: 'stopped', terminatedUnexpectedly: true } as Partial<SessionSummary>)).toBe('terminated')
    expect(kind({ archivedAt: '2026-01-02T00:00:00Z' })).toBe('archived')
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
})
