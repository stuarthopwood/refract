// #1864 (FR-255, FR-258): in both Session row layouts the branch reference sits inside the row's own button, so it is
// a non-focusable span. #2981: a child row's glyph is drawn once, and never beside a parent's toggle.
// The row's behaviour hooks and dialogs are stubbed because they need a DOM; the layout runs for real.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionListStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [] }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: {} }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./useSessionRowActions', () => {
  const noop = () => undefined
  const ref = { current: null }
  return {
    useSessionRowActions: () => ({
      isVisible: false, isFocusedPane: false, isSplitOpen: false, replaceFocused: noop, openInSplit: noop, open: noop,
      deleting: false, renaming: false, deleteOpen: false, setDeleteOpen: noop, resuming: false, resumeButtonRef: ref,
      worktreeMissing: false, rowRef: ref, openButtonRef: ref, menuTriggerRef: ref, focusListContainer: noop,
      startRenaming: noop, canResume: false, handleResume: noop, handleOpenButtonKeyDown: noop, actions: [],
      handleMenuCloseAutoFocus: noop, archiveDialog: null
    })
  }
})
vi.mock('./useSessionRowActivity', () => ({ useSessionRowActivity: () => null }))
vi.mock('./SessionDetailsCard', () => ({ SessionDetailsCard: ({ children }: { children: unknown }) => children }))
vi.mock('./SessionConversationsPopover', () => ({ SessionConversationsPopover: () => null }))
vi.mock('./SessionAgentsButton', () => ({ SessionAgentsButton: () => null }))
vi.mock('./ArchiveParentDialog', () => ({ ArchiveParentDialog: () => null }))
vi.mock('@/features/sessions/DeleteDialog', () => ({ DeleteDialog: () => null }))
vi.mock('@/components/useEnterOnAppear', () => ({ useEnterOnAppear: () => undefined }))
vi.mock('@/lib/useMinuteTick', () => ({ useMinuteTick: () => undefined }))

import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionSummary } from '../../../shared/ipc'
import type { Repository } from '../../../shared/model'
import { SessionRow, type SessionRowProps } from './SessionRow'
import { buildSessionTree, type FromLabel, type SessionTreeNode } from './sessionTree'
import type { SessionRowTreeProps } from './SessionRowTree'

const REPOSITORY = { id: 'repo-1', name: 'app', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
const SURFACE = { open: () => undefined, announce: () => undefined, fallbackFocus: () => undefined }

function session(branch: string): SessionSummary {
  return {
    kind: 'project', id: 's1', name: 'Fix it', repositoryId: 'repo-1', branch, baseBranch: 'main', worktreePath: null,
    sessionDir: null, currentConversation: null, lastMessageCount: null, createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z', archivedAt: null, status: 'idle', unread: false, launchedMode: 'ask',
    pendingMode: null
  } as unknown as SessionSummary
}

const LAYOUTS: Array<[string, (branch: string) => SessionRowProps]> = [
  ['list', (branch) => ({ session: session(branch), repository: REPOSITORY })],
  [
    'table',
    (branch) =>
      ({ layout: 'table', session: session(branch), repository: REPOSITORY, projectName: 'app', surface: SURFACE }) as unknown as SessionRowProps
  ]
]

const render = (props: SessionRowProps) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionRow, props)))
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0

describe('SessionRow branch reference', () => {
  it.each(LAYOUTS)('should render the %s layout reference as a non-focusable span with no second button or tab stop', (_layout, props) => {
    const linked = render(props('fix #12'))
    const unlinked = render(props('fix 12'))

    expect(linked).toMatch(/<span class="text-accent-text underline[^"]*"[^>]*>.*<span class="sr-only">#<\/span>12<\/span>/)
    expect(count(linked, /<button/g)).toBe(count(unlinked, /<button/g))
    expect(count(linked, /tabindex/gi)).toBe(count(unlinked, /tabindex/gi))
  })
})

describe('SessionRow child glyph', () => {
  const FROM: FromLabel = { name: 'Parent', suffix: null }
  const family = [
    { ...session('main'), id: 'p', name: 'Parent' },
    { ...session('b-c'), id: 'c', name: 'Child', parentSessionId: 'p' },
    { ...session('b-g'), id: 'g', name: 'Grandchild', parentSessionId: 'c' }
  ] as SessionSummary[]
  const treeFor = (id: string, from: FromLabel | null): SessionRowTreeProps => {
    const find = (nodes: readonly SessionTreeNode[]): SessionTreeNode | undefined =>
      nodes.map((n) => (n.session.id === id ? n : find(n.children))).find(Boolean)
    const found = find(buildSessionTree(family))
    if (!found) throw new Error(`no node ${id}`)
    return { node: found, roots: [found], from, open: true, selectedBelow: false }
  }
  const row = (id: string, tree?: SessionRowTreeProps, from?: FromLabel | null) =>
    render({ session: family.find((s) => s.id === id)!, repository: REPOSITORY, tree, from })

  it('draws exactly one glyph on a leaf child, named by its parent, with no toggle', () => {
    const html = row('g', treeFor('g', FROM))
    expect(count(html, /data-testid="session-child-glyph"/g)).toBe(1)
    expect(html).toContain('aria-label="from Parent"')
    expect(html).not.toMatch(/aria-label="(Collapse|Expand) /)
  })

  it('draws no glyph on a child that is also a parent, and keeps its toggle in the same slot', () => {
    const html = row('c', treeFor('c', FROM))
    expect(html).not.toContain('session-child-glyph')
    expect(count(html, /aria-label="Collapse Child"/g)).toBe(1)
  })

  it('draws the glyph on a flat-list row that has a from label and no tree', () => {
    const html = row('c', undefined, FROM)
    expect(count(html, /data-testid="session-child-glyph"/g)).toBe(1)
    expect(html).toContain('aria-label="from Parent"')
  })

  it('draws no glyph for a root or a flat row without a from label', () => {
    expect(row('p', treeFor('p', null))).not.toContain('session-child-glyph')
    expect(row('c', undefined, null)).not.toContain('session-child-glyph')
    expect(row('c')).not.toContain('session-child-glyph')
  })

  it('carries no from line in any row markup', () => {
    for (const html of [row('g', treeFor('g', FROM)), row('c', treeFor('c', FROM)), row('c', undefined, FROM)]) {
      expect(html).not.toContain('session-from-line')
    }
  })
})
