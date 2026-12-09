// The row renders with the real History popover (only its closed trigger is in the markup); behaviour hooks that need a DOM are stubbed.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const rowState = vi.hoisted(() => ({ deleting: false }))

vi.mock('@/state', () => ({
  isOpening: () => false,
  notifyPersistentError: () => undefined,
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionListStore: { getState: () => ({}) },
  useSessionsStore: Object.assign((select: (state: object) => unknown) => select({ sessions: [] }), { subscribe: () => () => undefined }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: {} }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('./useSessionRowActions', () => {
  const noop = () => undefined
  const ref = { current: null }
  return {
    useSessionRowActions: () => ({
      isVisible: false, isFocusedPane: false, isSplitOpen: false, replaceFocused: noop, openInSplit: noop, open: noop,
      deleting: rowState.deleting, renaming: false, deleteOpen: false, setDeleteOpen: noop, resuming: false, resumeButtonRef: ref,
      worktreeMissing: false, rowRef: ref, openButtonRef: ref, menuTriggerRef: ref, focusListContainer: noop,
      startRenaming: noop, canResume: false, handleResume: noop, handleOpenButtonKeyDown: noop, actions: [],
      handleMenuCloseAutoFocus: noop, archiveDialog: null
    })
  }
})
vi.mock('./useSessionRowActivity', () => ({ useSessionRowActivity: () => null }))
vi.mock('./SessionDetailsCard', () => ({ SessionDetailsCard: ({ children }: { children: unknown }) => children }))
vi.mock('./SessionAgentsButton', () => ({ SessionAgentsButton: () => null }))
vi.mock('./ArchiveParentDialog', () => ({ ArchiveParentDialog: () => null }))
vi.mock('@/features/sessions/DeleteDialog', () => ({ DeleteDialog: () => null }))
vi.mock('@/components/useEnterOnAppear', () => ({ useEnterOnAppear: () => undefined }))
vi.mock('@/lib/useMinuteTick', () => ({ useMinuteTick: () => undefined }))

import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionSummary } from '../../../shared/ipc'
import { SessionRow } from './SessionRow'

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    kind: 'project', id: 's1', name: 'Fix it', repositoryId: 'repo-1', branch: 'fix', baseBranch: 'main', worktreePath: null,
    sessionDir: null, currentConversation: null, lastMessageCount: null, createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z', archivedAt: null, status: 'idle', unread: false, launchedMode: 'ask',
    pendingMode: null, ...overrides
  } as unknown as SessionSummary
}

const render = (overrides?: Partial<SessionSummary>) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionRow, { session: session(overrides), repository: undefined })))

beforeEach(() => {
  rowState.deleting = false
})

describe('SessionRow History button', () => {
  it('Given an idle Project Session, When it renders, Then the History button sits before More actions and is the only Conversations control', () => {
    const html = render()
    const history = html.indexOf('aria-label="Conversations"')
    expect(history).toBeGreaterThan(-1)
    expect(history).toBeLessThan(html.indexOf('More actions for'))
    expect(html).not.toContain('Show conversations for')
  })

  it('Given an Archived Session, When it renders, Then it has no History button', () => {
    expect(render({ archivedAt: '2026-02-01T00:00:00Z' })).not.toContain('aria-label="Conversations')
  })

  it('Given the Personal Agent, When it renders, Then it has no History button', () => {
    expect(render({ kind: 'personal' })).not.toContain('aria-label="Conversations')
  })

  it('Given a Session being deleted, When it renders, Then it has no History button', () => {
    rowState.deleting = true
    expect(render()).not.toContain('aria-label="Conversations')
  })

  it('Given a row with and one without the History button, When they render, Then the first reserves more room beside the name, for a pointer and for touch', () => {
    const reserve = (html: string) => {
      const [, pointer, touch] = html.match(/ pr-(\d+) \[@media\(hover:none\)\]:pr-(\d+)/) ?? []
      return { pointer: Number(pointer), touch: Number(touch) }
    }
    const withHistory = reserve(render())
    const without = reserve(render({ archivedAt: '2026-02-01T00:00:00Z' }))
    expect(without.pointer).toBeGreaterThan(0)
    expect(withHistory.pointer).toBeGreaterThan(without.pointer)
    expect(withHistory.touch).toBeGreaterThan(without.touch)
  })

  it('Given an idle Project Session, When it renders, Then the context-menu trigger is the row element that holds the open and History buttons, not the History button', () => {
    const html = render()
    expect(html.match(/data-slot="context-menu-trigger"/g)).toHaveLength(1)
    const trigger = html.match(/<div[^>]*data-slot="context-menu-trigger"[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('items-start gap-1')
    expect(trigger).toContain('data-state="closed"')
    const at = html.indexOf(trigger)
    expect(html.indexOf('data-session-open="s1"')).toBeGreaterThan(at)
    expect(html.indexOf('aria-label="Conversations"')).toBeGreaterThan(at)
    expect(html.match(/<button[^>]*aria-label="Conversations"[^>]*>/)?.[0]).not.toContain('data-slot="context-menu-trigger"')
  })
})
