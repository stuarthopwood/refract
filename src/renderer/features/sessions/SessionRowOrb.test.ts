// #2061, #2152: a real SessionRow render. The Personal Agent row is one line with the orb in place of the status
// icon; a branchless Project row keeps its two-line height. The row's behaviour hooks and dialogs are stubbed
// because they need a DOM, but the row's own layout and name logic run for real.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ items: [] as { id: string; kind: string }[] }))

// The `@/state` barrel registers dev globals on `window`, which this DOM-free test has none of.
vi.mock('@/state', () => ({
  useSessionListStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [] }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: {} }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: { s1: { items: mocks.items } } })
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
import { SessionRow } from './SessionRow'

function session(over: Partial<SessionSummary>): SessionSummary {
  return {
    kind: 'personal', id: 's1', name: 'My Agent', repositoryId: null, branch: null, baseBranch: null, worktreePath: null,
    sessionDir: null, currentConversation: null, lastMessageCount: null, createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z', archivedAt: null, status: 'idle', unread: false, launchedMode: 'ask',
    pendingMode: null, ...over
  } as SessionSummary
}

const render = (row: SessionSummary) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionRow, { session: row })))

describe('SessionRow orb and line two (#2061, #2152)', () => {
  beforeEach(() => {
    mocks.items = []
  })

  it('renders the Personal Agent row on one line with the orb in place of the status icon', () => {
    const html = render(session({}))
    expect(html).toContain('data-agent-orb="idle"')
    expect(html).not.toContain('min-h-11')
  })

  it('keeps the two-line height on a branchless Project row, which has no orb', () => {
    const html = render(session({ kind: 'project', id: 's2', name: 'Docs' } as Partial<SessionSummary>))
    expect(html).toContain('min-h-11')
    expect(html).not.toContain('data-agent-orb')
  })

  it('appends ", error" to the Personal Agent row name when its orb is in the error state', () => {
    mocks.items = [{ id: 'e', kind: 'turn-error' }]
    expect(render(session({}))).toMatch(/aria-label="My Agent[^"]*, error"/)
  })

  it('names the row "<name>, Personal Agent" and follows a rename', () => {
    expect(render(session({}))).toContain('aria-label="My Agent, Personal Agent')
    expect(render(session({ name: 'Skippy' }))).toContain('aria-label="Skippy, Personal Agent')
  })
})
