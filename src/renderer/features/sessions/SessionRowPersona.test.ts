// #2675 (FR-753), #2787 (FR-947): a Manager's persona and role sit on line 2 in the metadata rail, never beside the Session name;
// no other row and not the Director shows one. The row's behaviour hooks and dialogs are stubbed because they need a DOM; the layout runs for real.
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
import { SessionRow } from './SessionRow'

const REPOSITORY = { id: 'repo-1', name: 'app', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

function row(extra: Record<string, unknown>): string {
  const session = {
    kind: 'project', id: 's1', name: 'Fix it', repositoryId: 'repo-1', branch: 'fix', baseBranch: 'main', worktreePath: null,
    sessionDir: null, currentConversation: null, lastMessageCount: null, createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z', archivedAt: null, status: 'idle', unread: false, launchedMode: 'ask',
    pendingMode: null, ...extra
  } as unknown as SessionSummary
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionRow, { session, repository: REPOSITORY })))
}

describe('Session row persona', () => {
  const persona = { displayName: 'Priya Shah', title: 'Engineering manager' }

  it('Given a Manager with a persona, Then the persona and role show once, in the line-2 rail after the name, and join the accessible name', () => {
    const html = row({ workingMode: 'manager', persona })
    expect(html.match(/Priya Shah · Engineering manager/g)).toHaveLength(1)
    expect(html.indexOf('Fix it')).toBeLessThan(html.indexOf('Priya Shah · Engineering manager'))
    expect(html).toContain('Fix it, Priya Shah, Engineering manager')
  })

  it('Given a persona, Then line 1 draws no PersonaName', () => {
    const html = row({ workingMode: 'manager', persona })
    expect(html).not.toMatch(/text-muted-foreground[^>]*>, /)
    expect(html).not.toContain('max-w-[50%] shrink-0 text-xs')
  })

  it('Given a normal Session or the Director, Then no persona is drawn', () => {
    expect(row({})).not.toContain('Priya Shah')
    const director = row({ workingMode: 'director', persona: null })
    expect(director).not.toContain('Priya Shah')
    expect(director).not.toMatch(/text-muted-foreground[^>]*>, /)
  })

  it('Given personas are off, Then the branch alone fills line 2 with no dot', () => {
    const html = row({ workingMode: 'manager', persona: null })
    expect(html).toContain('fix')
    expect(html).not.toContain('aria-hidden="true" class="shrink-0">·')
  })

  it('Given a whitespace-only persona, Then no rail text or separator is drawn', () => {
    const html = row({ workingMode: 'manager', persona: { displayName: ' ', title: ' ' } })
    expect(html).not.toContain('·')
  })
})
