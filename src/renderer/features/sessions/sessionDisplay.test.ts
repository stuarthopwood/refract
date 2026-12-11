import { describe, expect, it, vi } from 'vitest'
import type { DiffStat, SessionSummary } from '../../../shared/ipc'
import type { Repository } from '../../../shared/model'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))

import {
  activeSessionCount,
  activeSessionEntries,
  activeSessionLine,
  activeSessionsAccessibleText,
  activeSessionText,
  archivedCountByRepository,
  collapsedActiveSessions,
  emptyGroupText,
  formatDiffStatAccessible,
  formatDiffStatFiles,
  isActiveSession,
  visibleProjectEntries
} from './sessionDisplay'

function session(over: Partial<SessionSummary> & { id: string }): SessionSummary {
  return { name: over.id, status: 'idle', unread: false, archivedAt: undefined, ...over } as unknown as SessionSummary
}

const working = (id: string, name = id): SessionSummary => session({ id, name, status: 'working' })

describe('isActiveSession (issue #1854)', () => {
  it.each([
    ['working', { status: 'working' }, true],
    ['needs you', { status: 'needs-you' }, true],
    ['paused mid-turn', { status: 'idle', pause: 'paused' }, true],
    ['pausing', { status: 'working', pause: 'pausing' }, true],
    ['idle', { status: 'idle' }, false],
    ['idle with an unseen reply', { status: 'idle', unread: true }, false],
    ['stopped', { status: 'stopped' }, false]
  ] as const)('%s -> %s', (_name, fields, expected) => {
    expect(isActiveSession(fields as Pick<SessionSummary, 'status' | 'unread' | 'pause'>)).toBe(expected)
  })
})

describe('activeSessionLine', () => {
  it('no longer reads a "Waiting for N subagents" line while agents run', () => {
    const s = session({ id: 'a', status: 'working', activity: { runningSubagents: 2 } } as Partial<SessionSummary> & { id: string })
    expect(activeSessionLine(s)).not.toContain('subagent')
  })

  it('reads the pause label for a paused Session', () => {
    expect(activeSessionLine(session({ id: 'a', status: 'idle', pause: 'paused' }))).toBe('Paused')
  })

  it('reads the needs-you line', () => {
    expect(activeSessionLine(session({ id: 'a', status: 'needs-you' }))).toBe('Waiting for your answer')
  })
})

describe('activeSessionEntries', () => {
  it('lists only active Sessions with their name and line, in order', () => {
    const entries = activeSessionEntries([working('a', 'Alpha'), session({ id: 'b', status: 'idle' }), session({ id: 'c', name: 'Gamma', status: 'needs-you' })])
    expect(entries.map((entry) => entry.name)).toEqual(['Alpha', 'Gamma'])
    expect(entries).toHaveLength(2)
  })

  it('is empty when every Session is idle or stopped', () => {
    expect(activeSessionEntries([session({ id: 'a' }), session({ id: 'b', status: 'stopped' })])).toEqual([])
  })
})

describe('collapsedActiveSessions', () => {
  const sessions = [working('a'), working('b'), session({ id: 'c' })]

  it('counts the active Sessions while the group is collapsed', () => {
    expect(collapsedActiveSessions(sessions, false)).toHaveLength(2)
  })

  it('shows nothing while the group is expanded', () => {
    expect(collapsedActiveSessions(sessions, true)).toEqual([])
  })

  it('shows nothing for a collapsed group with only idle Sessions', () => {
    expect(collapsedActiveSessions([session({ id: 'a' })], false)).toEqual([])
  })
})

describe('tooltip and accessible text', () => {
  it('formats a line as "Name: status"', () => {
    expect(activeSessionText({ id: 'a', name: 'Refract Dev Team', line: 'Waiting for 2 subagents' })).toBe('Refract Dev Team: Waiting for 2 subagents')
  })

  it('names the count and every Session in the accessible name', () => {
    const text = activeSessionsAccessibleText([
      { id: 'a', name: 'Alpha', line: 'Working...' },
      { id: 'b', name: 'Beta', line: 'Waiting for your answer' }
    ])
    expect(text).toBe('2 active Sessions: Alpha: Working...; Beta: Waiting for your answer')
  })

  it('uses the singular for one Session and null for none', () => {
    expect(activeSessionsAccessibleText([{ id: 'a', name: 'Alpha', line: 'x' }])).toBe('1 active Session: Alpha: x')
    expect(activeSessionsAccessibleText([])).toBeNull()
  })
})

describe('diff stat wording (issue #2111, FR-221)', () => {
  const stat = (over: Partial<DiffStat>): DiffStat => ({ files: 3, additions: 5, deletions: 2, partial: false, ...over })

  it('shows the exact count at 200 files or fewer', () => {
    expect(formatDiffStatFiles(stat({ files: 3, partial: false }))).toBe('3 files changed')
    expect(formatDiffStatFiles(stat({ files: 200 }))).toBe('200 files changed')
  })

  it('uses the singular for one file and reads zero for a clean tree', () => {
    expect(formatDiffStatFiles(stat({ files: 1 }))).toBe('1 file changed')
    expect(formatDiffStatFiles(stat({ files: 0, additions: 0, deletions: 0 }))).toBe('0 files changed')
  })

  it('shows 200+ with no "(partial)" suffix once the cap stopped the count', () => {
    expect(formatDiffStatFiles(stat({ files: 200, partial: true }))).toBe('200+ files changed')
    expect(formatDiffStatFiles(stat({ files: 201, partial: true }))).toBe('200+ files changed')
    expect(formatDiffStatFiles(stat({ partial: true }))).not.toContain('partial')
  })

  it('describes a capped result as "more than 200 files changed" with line counts as floors', () => {
    expect(formatDiffStatAccessible(stat({ files: 201, partial: true }))).toBe('more than 200 files changed: at least 5 additions and at least 2 deletions')
    expect(formatDiffStatAccessible(stat({ files: 200, partial: true }))).toBe('more than 200 files changed: at least 5 additions and at least 2 deletions')
  })

  it('describes an exact result with its full count and singular nouns', () => {
    expect(formatDiffStatAccessible(stat({ files: 1, additions: 1, deletions: 1 }))).toBe('1 file changed: 1 addition, 1 deletion')
    expect(formatDiffStatAccessible(stat({ files: 1200 }))).toBe(`${new Intl.NumberFormat().format(1200)} files changed: 5 additions, 2 deletions`)
  })
})

describe('emptyGroupText (issue #2840, FR-928)', () => {
  it('reads "No sessions yet" for a Project with no Sessions in the registry', () => {
    expect(emptyGroupText(0, 0)).toBe('No sessions yet')
  })

  it('reads "No active sessions" for a Project whose only Sessions are archived', () => {
    expect(emptyGroupText(0, 1)).toBe('No active sessions')
    expect(emptyGroupText(0, 3)).toBe('No active sessions')
  })

  it('reads "No active sessions" when listed Sessions exist but none is active, as before', () => {
    expect(emptyGroupText(2, 0)).toBe('No active sessions')
    expect(emptyGroupText(2, 1)).toBe('No active sessions')
  })
})

describe('archivedCountByRepository (issue #2840, FR-928)', () => {
  const sessionsOf = (...items: Array<[string, string, Partial<SessionSummary>?]>) =>
    items.map(([id, repositoryId, over]) => session({ id, kind: 'project', repositoryId, ...over } as Partial<SessionSummary> & { id: string }))

  it('counts a Project\'s archived Sessions, hidden ones included, and ignores live ones and other Projects', () => {
    const counts = archivedCountByRepository(
      sessionsOf(['a', 'r1', { archivedAt: '2026-12-01T00:00:00Z' }], ['b', 'r1', { archivedAt: '2026-12-01T00:00:00Z', hiddenAt: '2026-12-02T00:00:00Z' }], ['c', 'r1'], ['d', 'r2'])
    )
    expect(counts.get('r1')).toBe(2)
    expect(counts.has('r2')).toBe(false)
  })

  it('does not count an archived personal Session, which is not a Project Session', () => {
    const counts = archivedCountByRepository([
      session({ id: 'p', kind: 'personal', repositoryId: null, archivedAt: '2026-12-01T00:00:00Z' } as Partial<SessionSummary> & { id: string })
    ])
    expect(counts.size).toBe(0)
  })
})

describe('activeSessionCount', () => {
  it('excludes archived Sessions and follows archiving and adding', () => {
    const a = session({ id: 'a' })
    const b = session({ id: 'b' })
    expect(activeSessionCount([a, b, session({ id: 'c', archivedAt: '2026-01-01T00:00:00Z' })])).toBe(2)
    expect(activeSessionCount([a, { ...b, archivedAt: '2026-01-01T00:00:00Z' }])).toBe(1)
    expect(activeSessionCount([a, b, session({ id: 'd' })])).toBe(3)
    expect(activeSessionCount([])).toBe(0)
  })
})

describe('visibleProjectEntries (issue #2784, FR-943)', () => {
  const repo = (id: string) => ({ id, name: id }) as unknown as Repository
  const repos = [repo('r1'), repo('r2'), repo('r3')]
  const mine = (id: string, repositoryId: string, over: Partial<SessionSummary> = {}) =>
    session({ id, kind: 'project', repositoryId, ...over } as Partial<SessionSummary> & { id: string })
  const listed = (...entries: Array<[string, SessionSummary[]]>) => new Map(entries)

  it('counts every Project when there is no filter, including one with no Sessions', () => {
    const entries = visibleProjectEntries(repos, [], listed(), false, false)
    expect(entries.map((entry) => entry.repository.id)).toEqual(['r1', 'r2', 'r3'])
  })

  it('is empty with no Projects', () => {
    expect(visibleProjectEntries([], [], listed(), false, false)).toEqual([])
  })

  it('drops a Project whose only live Sessions are hidden until Show hidden is on', () => {
    const hidden = mine('h', 'r2', { hiddenAt: '2026-12-01T00:00:00Z' })
    expect(visibleProjectEntries(repos, [hidden], listed(), false, false).map((entry) => entry.repository.id)).toEqual(['r1', 'r3'])
    expect(visibleProjectEntries(repos, [hidden], listed(['r2', [hidden]]), false, true)).toHaveLength(3)
  })

  it('counts only the Projects with a matching Session while a filter is active', () => {
    const match = mine('a', 'r1')
    expect(visibleProjectEntries(repos, [match], listed(['r1', [match]]), true, false).map((entry) => entry.repository.id)).toEqual(['r1'])
  })
})
