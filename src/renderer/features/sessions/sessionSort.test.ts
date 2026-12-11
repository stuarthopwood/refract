import { describe, expect, it, vi } from 'vitest'

// sessionTree imports sessionDisplay, whose store barrel needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import type { SessionSummary } from '../../../shared/ipc'
import type { SessionStatus } from '../../../shared/model'
import { buildSessionTree } from './sessionTree'
import { SESSION_SORT_LABELS, sortSessions } from './sessionSort'

interface Fixture {
  id: string
  name: string
  status: SessionStatus
  createdAt: string
  lastActivityAt: string
  repositoryId: string
  archivedAt: null
  parentSessionId: string | null
}

function s(id: string, over: Partial<Fixture> = {}): Fixture {
  return {
    id,
    name: id,
    status: 'idle',
    createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z',
    repositoryId: 'r1',
    archivedAt: null,
    parentSessionId: null,
    ...over
  }
}

const ids = (list: readonly { id: string }[]) => list.map((item) => item.id)

function toSummary(fixture: Fixture): SessionSummary {
  return {
    kind: 'project',
    branch: `b-${fixture.id}`,
    baseBranch: 'main',
    worktreePath: `/w/${fixture.id}`,
    sessionDir: null,
    currentConversation: null,
    lastMessageCount: null,
    unread: false,
    launchedMode: 'ask',
    pendingMode: null,
    ...fixture
  } as SessionSummary
}

describe('sortSessions recent', () => {
  it('puts the latest activity first', () => {
    const list = [
      s('old', { lastActivityAt: '2026-01-01T00:00:00Z' }),
      s('new', { lastActivityAt: '2026-03-01T00:00:00Z' }),
      s('mid', { lastActivityAt: '2026-02-01T00:00:00Z' })
    ]
    expect(ids(sortSessions(list, 'recent'))).toEqual(['new', 'mid', 'old'])
  })

  it('keeps input order for equal activity', () => {
    expect(ids(sortSessions([s('b'), s('a'), s('c')], 'recent'))).toEqual(['b', 'a', 'c'])
  })

  it('orders fractional-second and offset timestamps by instant, not by text', () => {
    const list = [
      s('whole', { lastActivityAt: '2026-01-01T00:00:00Z' }),
      s('fraction', { lastActivityAt: '2026-01-01T00:00:00.5Z' }),
      s('offset', { lastActivityAt: '2026-01-01T01:00:00+02:00' }),
      s('later', { lastActivityAt: '2026-01-01T00:00:01Z' })
    ]
    expect(ids(sortSessions(list, 'recent'))).toEqual(['later', 'fraction', 'whole', 'offset'])
  })
})

describe('sortSessions name', () => {
  it('orders case-insensitively with numbers by value', () => {
    const list = [s('1', { name: 'beta' }), s('2', { name: 'Alpha' }), s('3', { name: 'item 10' }), s('4', { name: 'item 2' })]
    expect(ids(sortSessions(list, 'name'))).toEqual(['2', '1', '4', '3'])
  })

  it('breaks a name tie with the newest created first, then input order', () => {
    const list = [
      s('older', { name: 'same', createdAt: '2026-01-01T00:00:00Z' }),
      s('newer', { name: 'Same', createdAt: '2026-02-01T00:00:00Z' }),
      s('twin1', { name: 'same', createdAt: '2026-01-01T00:00:00Z' })
    ]
    expect(ids(sortSessions(list, 'name'))).toEqual(['newer', 'older', 'twin1'])
  })
})

describe('sortSessions status', () => {
  it('ranks needs-you, working, idle, then stopped', () => {
    const list = [s('i', { status: 'idle' }), s('x', { status: 'stopped' }), s('w', { status: 'working' }), s('n', { status: 'needs-you' })]
    expect(ids(sortSessions(list, 'status'))).toEqual(['n', 'w', 'i', 'x'])
  })

  it('breaks a status tie with the latest activity first', () => {
    const list = [
      s('a', { lastActivityAt: '2026-01-01T00:00:00Z' }),
      s('b', { lastActivityAt: '2026-02-01T00:00:00Z' })
    ]
    expect(ids(sortSessions(list, 'status'))).toEqual(['b', 'a'])
  })
})

describe('sortSessions generally', () => {
  it('returns a new array and leaves the input untouched', () => {
    const list = [s('a', { lastActivityAt: '2026-01-01T00:00:00Z' }), s('b', { lastActivityAt: '2026-02-01T00:00:00Z' })]
    const sorted = sortSessions(list, 'recent')
    expect(sorted).not.toBe(list)
    expect(ids(list)).toEqual(['a', 'b'])
  })

  it('labels every order', () => {
    expect(SESSION_SORT_LABELS).toEqual({ recent: 'Recent activity', name: 'Name (A-Z)', status: 'Status (needs you first)' })
  })

  it('orders siblings at every nesting level once the tree is built', () => {
    const list = [
      s('p1', { name: 'b-parent' }),
      s('c2', { name: 'z-child', parentSessionId: 'p1' }),
      s('p2', { name: 'a-parent' }),
      s('c1', { name: 'y-child', parentSessionId: 'p1' })
    ]
    const roots = buildSessionTree(sortSessions(list.map(toSummary), 'name'))
    expect(roots.map((node) => node.session.id)).toEqual(['p2', 'p1'])
    expect(roots[1]?.children.map((node) => node.session.id)).toEqual(['c1', 'c2'])
  })
})
