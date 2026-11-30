// #1864 (FR-253, FR-258): the header's PR, issue and touched-item badges carry an Item card reference but stay one button (#1745).
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Repository, TouchedRef } from '../../../shared/model'

vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  usePinnedPanelsStore: { getState: () => ({}) }
}))

import { LinkedIssueControls } from './header/LinkedIssueControls'
import { PullRequestControls } from './header/PullRequestControls'
import { TouchedRefControls } from './header/TouchedRefControls'
import { RemoteAccessSlot } from './RemoteAccessButton'
import { showRemoteAccess } from './remoteAccess'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
const inProvider = (element: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, element))

/** One badge: a single outer button holding a card trigger that is a span, never a second tab stop. */
function expectOneButtonWithReference(html: string, text: string) {
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).toContain(text)
  expect(html).toContain('data-item-type')
  expect(html).not.toMatch(/<a[ >]|tabindex/i)
}

describe('ChatHeader item reference badges', () => {
  it('Given a pull request, Then its badge is one button with a reference inside', () => {
    const html = inProvider(
      createElement(PullRequestControls, {
        sessionId: 's1',
        repositoryId: 'repo-1',
        repository: REPOSITORY,
        pullRequest: { number: 42, url: 'https://github.com/me/app/pull/42', state: 'open', checks: null, linkedIssues: [] },
        liveState: null
      })
    )
    expectOneButtonWithReference(html, '#42')
    expect(html).toContain('aria-label="#42')
  })

  it('Given linked issues, Then the first issue badge is one button with a reference inside', () => {
    const html = inProvider(
      createElement(LinkedIssueControls, {
        sessionId: 's1',
        repositoryId: 'repo-1',
        repository: REPOSITORY,
        issues: [{ number: 7, state: 'open', title: 'Broken header' }]
      })
    )
    expectOneButtonWithReference(html, '#7')
  })

  it('Given a touched item and no linked ones, Then the touched badge is one button with a reference inside', () => {
    const item: TouchedRef = { ownerRepo: 'me/app', repositoryId: 'repo-1', kind: 'issue', number: 9, title: 'Touched', url: 'https://github.com/me/app/issues/9', state: 'open', lastTouchedAt: 1 }
    const html = inProvider(createElement(TouchedRefControls, { sessionId: 's1', repository: REPOSITORY, mode: 'badge', items: [item] }))
    expectOneButtonWithReference(html, '#9')
  })

  it('Given no Project, Then the badge text still renders and stays one button', () => {
    const html = inProvider(
      createElement(PullRequestControls, {
        sessionId: 's1',
        repositoryId: 'repo-1',
        repository: undefined,
        pullRequest: { number: 42, url: 'https://github.com/me/app/pull/42', state: 'open', checks: null, linkedIssues: [] },
        liveState: null
      })
    )
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('#42')
  })
})

// #1639 (FR-341): the Remote access button exists only while omp reports a collab host; today it never does.
describe('ChatHeader Remote access gate', () => {
  it('Given a closed or unreported gate, Then showRemoteAccess is false', () => {
    expect(showRemoteAccess({ collabHostAvailable: false })).toBe(false)
    expect(showRemoteAccess({})).toBe(false)
  })

  it('Given an open gate, Then showRemoteAccess is true', () => {
    expect(showRemoteAccess({ collabHostAvailable: true })).toBe(true)
  })

  it('Given a closed gate, Then no Remote access button renders at all, not a disabled one', () => {
    const html = inProvider(createElement(RemoteAccessSlot, { state: { collabHostAvailable: false } }))
    expect(html).toBe('')
  })

  it('Given an open gate, Then one enabled button named Remote access renders', () => {
    const html = inProvider(createElement(RemoteAccessSlot, { state: { collabHostAvailable: true } }))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Remote access"')
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/)
  })
})
