// #1864 (FR-254): the detail title links `#123` references; the issue's own number stays plain text.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useThemeKey: () => 'light',
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] }),
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))
vi.mock('@/features/pull-requests/prImages', () => ({ resolvePullRequestImage: vi.fn() }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { IssueBody, IssueTitle } from './IssueDetail'

const render = (title: string) => renderToStaticMarkup(createElement(IssueTitle, { repositoryId: 'repo-1', title, number: 7 }))

describe('IssueTitle', () => {
  it('links a reference in the title as a focusable button', () => {
    const html = render('Follow-up to #12')
    expect(html).toContain('<button')
    expect(html).toContain('<span class="sr-only">#</span>12')
  })

  it('keeps the issue number as plain text after the title', () => {
    const html = render('Follow-up to #12')
    expect(html).toMatch(/<span class="font-normal text-muted-foreground">#7<\/span>/)
    expect(html.match(/<button/g)).toHaveLength(1)
  })

  it('renders a title with no reference as plain text', () => {
    expect(render('Nothing to link')).not.toContain('<button')
  })
})

describe('IssueBody', () => {
  const renderBody = (body: string) =>
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(IssueBody, { id: 'issue-body', body, repositoryId: 'repo-1' })))

  it('should resolve a reference through the repository with an empty sessions store', () => {
    const html = renderBody('Blocked by #12')
    expect(html).toContain('<button')
    expect(html).toContain('<span class="sr-only">#</span>12')
  })

  it('should leave a body with no reference unlinked', () => {
    expect(renderBody('Nothing to link')).not.toContain('<button')
  })
})
