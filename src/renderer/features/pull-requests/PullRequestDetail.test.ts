// #1864 (FR-254): the detail title and description link `#123` through the repository, since the view has no Session.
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
vi.mock('./prImages', () => ({ resolvePullRequestImage: vi.fn() }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { PullRequestDescription, PullRequestTitleText } from './PullRequestDetail'

const renderTitle = (title: string) => renderToStaticMarkup(createElement(PullRequestTitleText, { title, number: 7, repositoryId: 'repo-1' }))
const renderDescription = (description: string) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PullRequestDescription, { number: 7, description, repositoryId: 'repo-1' })))

describe('PullRequestTitleText', () => {
  it('should link a reference in the title as a focusable button and keep the own number plain', () => {
    const html = renderTitle('Follow-up to #12')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('#12')
    expect(html).toMatch(/<span class="font-normal text-muted-foreground">#7<\/span>/)
  })

  it('should render a title with no reference as plain text', () => {
    expect(renderTitle('Nothing to link')).not.toContain('<button')
  })
})

describe('PullRequestDescription', () => {
  it('should resolve a reference through the repository with an empty sessions store', () => {
    const html = renderDescription('Fixes #12')
    expect(html).toContain('<button')
    expect(html).toContain('#12')
  })

  it('should leave a description with no reference unlinked', () => {
    expect(renderDescription('Nothing to link')).not.toContain('<button')
  })
})
