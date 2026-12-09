// SC-001: one rename reaches every surface that names the Personal Agent. The surfaces read the same Session list, so
// the test renders the row, the repo-only empty state, the composer prompt and the Settings field against one list,
// renames once, and checks that every string moved with no stale name left behind. No jsdom: static markup.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sessions: [] as Record<string, unknown>[] }))

vi.mock('@/state', () => ({
  useSessionListStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions, rename: () => Promise.resolve(true) }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: {}, setPersonalAgentMessageable: () => undefined }),
  useTranscriptStore: (select: (state: object) => unknown) => select({ bySession: {} })
}))
vi.mock('@/features/sessions/useSessionRowActions', () => {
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
vi.mock('@/features/sessions/useSessionRowActivity', () => ({ useSessionRowActivity: () => null }))
vi.mock('@/features/sessions/SessionDetailsCard', () => ({ SessionDetailsCard: ({ children }: { children: unknown }) => children }))
vi.mock('@/features/sessions/SessionConversationsPopover', () => ({ SessionConversationsPopover: () => null }))
vi.mock('@/features/sessions/SessionAgentsButton', () => ({ SessionAgentsButton: () => null }))
vi.mock('@/features/sessions/ArchiveParentDialog', () => ({ ArchiveParentDialog: () => null }))
vi.mock('@/features/sessions/DeleteDialog', () => ({ DeleteDialog: () => null }))
vi.mock('@/components/useEnterOnAppear', () => ({ useEnterOnAppear: () => undefined }))
vi.mock('@/lib/useMinuteTick', () => ({ useMinuteTick: () => undefined }))

import { RequiresRepository } from '@/components/RequiresRepository'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ComposerPrompt } from '@/features/chat/ComposerPrompt'
import { SessionRow } from '@/features/sessions/SessionRow'
import { PersonalAgentNameGroup } from '@/features/settings/PersonalAgentNameGroup'
import type { SessionSummary } from '../../../shared/ipc'

function personal(name: string): Record<string, unknown> {
  return {
    kind: 'personal', id: 'p1', name, repositoryId: null, branch: null, baseBranch: null, worktreePath: null,
    sessionDir: null, currentConversation: null, lastMessageCount: null, createdAt: '2026-01-01T00:00:00Z',
    lastActivityAt: '2026-01-01T00:00:00Z', archivedAt: null, status: 'idle', unread: false, launchedMode: 'ask',
    pendingMode: null
  }
}

function renderSurfaces(): Record<'row' | 'empty' | 'composer' | 'settings', string> {
  const row = mocks.sessions[0] as unknown as SessionSummary
  return {
    row: renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionRow, { session: row }))),
    empty: renderToStaticMarkup(createElement(RequiresRepository, { sessionId: 'p1', children: null })),
    composer: renderToStaticMarkup(createElement(ComposerPrompt, { sessionId: 'p1', sideQuestion: false, enterQueuedFollowUp: false })),
    settings: renderToStaticMarkup(createElement(PersonalAgentNameGroup))
  }
}

describe('Personal Agent rename across surfaces (SC-001)', () => {
  it('Given one rename, Then the row, empty state, composer prompt and Settings field all show the new name', () => {
    mocks.sessions = [personal('My Agent')]
    const before = renderSurfaces()
    expect(before.row).toContain('aria-label="My Agent, Personal Agent')
    expect(before.empty).toContain('My Agent isn&#x27;t linked to a Project')
    expect(before.composer).toContain('Message My Agent')
    expect(before.settings).toContain('value="My Agent"')
    expect(before.settings).toContain('Let other Sessions message My Agent')

    mocks.sessions = [personal('Skippy')]
    const after = renderSurfaces()
    expect(after.row).toContain('aria-label="Skippy, Personal Agent')
    expect(after.empty).toContain('Skippy isn&#x27;t linked to a Project')
    expect(after.composer).toContain('Message Skippy')
    expect(after.settings).toContain('value="Skippy"')
    expect(after.settings).toContain('Let other Sessions message Skippy')
    for (const html of Object.values(after)) expect(html).not.toContain('My Agent')
  })
})
