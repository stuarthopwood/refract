import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '../../../shared/ipc'
import type { Repository } from '../../../shared/model'

const captured = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))

vi.mock('@/state', () => ({
  useSessionsStore: { getState: () => ({ refresh: () => undefined }) },
  usePinnedPanelsStore: { getState: () => ({}) },
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))
vi.mock('@/components/ui/exclusive-menu', () => ({ useAnyMenuOpen: () => false }))
vi.mock('./useWorktreeActions', () => ({ useWorktreeActions: () => ({ copyPath: () => undefined, reveal: () => undefined }) }))
vi.mock('@/components/ui/hover-card', () => ({
  HoverCard: (props: Record<string, unknown> & { children: ReactNode }) => {
    captured.props = props
    return props.children
  },
  HoverCardTrigger: ({ children }: { children: ReactNode }) => children,
  HoverCardContent: ({ children }: { children: ReactNode }) => children
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { SESSION_DETAILS_OPEN_DELAY_MS, SessionDetailsCard } from './SessionDetailsCard'

describe('SessionDetailsCard hover card wiring (issue #1760, FR-192)', () => {
  const session = {
    id: 's1',
    name: 'Alpha',
    status: 'idle',
    unread: false,
    lastActivityAt: '2026-11-27T10:00:00.000Z'
  } as unknown as SessionSummary
  const renderCard = (): void => {
    renderToStaticMarkup(
      createElement(SessionDetailsCard, { session, worktreeMissing: false, children: createElement('button', null, 'Row') })
    )
  }

  it('opens after 1200 ms, not Radix 700 ms or the old 750 ms', () => {
    renderCard()
    expect(SESSION_DETAILS_OPEN_DELAY_MS).toBe(1200)
    expect(captured.props?.openDelay).toBe(1200)
  })

  it('opts in to staying closed after a click until the pointer leaves and returns', () => {
    renderCard()
    expect(captured.props?.suppressAfterClick).toBe(true)
  })
})

describe('SessionDetailsCard branch line references (#1864, FR-255)', () => {
  const repository = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
  const projectSession = {
    id: 's1',
    kind: 'project',
    name: 'Alpha',
    status: 'idle',
    unread: false,
    branch: 'fix #12 crash',
    baseBranch: 'main',
    worktreePath: 'C:/wt/alpha',
    lastActivityAt: '2026-11-27T10:00:00.000Z'
  } as unknown as SessionSummary
  const render = (repo: Repository | undefined) =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(SessionDetailsCard, { session: projectSession, repository: repo, worktreeMissing: false, children: createElement('button', null, 'Row') })
      )
    )

  it('should_link_a_reference_in_the_branch_as_a_non_focusable_span_because_the_card_closes_on_blur', () => {
    const html = render(repository)
    expect(html).toMatch(/<span class="text-accent-text underline[^>]*>.*#12/)
    expect(html).not.toMatch(/<button[^>]*>[^<]*(<[^>]*>)*[^<]*#12/)
    expect(html).not.toMatch(/tabindex/i)
  })

  it('leaves_a_bare_reference_as_text_without_a_Project', () => {
    const html = render(undefined)
    expect(html).toContain('fix #12 crash')
    expect(html).not.toContain('text-accent-text underline')
  })
})
