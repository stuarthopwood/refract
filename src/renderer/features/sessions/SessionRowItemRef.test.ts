// #1864 (FR-255, FR-258): in both Session row layouts the branch reference sits inside the row's own button, so it is
// a non-focusable span. The row's behaviour hooks and dialogs are stubbed because they need a DOM; the layout runs for real.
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
