// #1864 (FR-254): the detail title links `#123` references; the issue's own number stays plain text.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  usePinnedPanelsStore: { getState: () => ({}) },
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))
vi.mock('@/features/pull-requests/prImages', () => ({ resolvePullRequestImage: vi.fn() }))

import { IssueTitle } from './IssueDetail'

const render = (title: string) => renderToStaticMarkup(createElement(IssueTitle, { repositoryId: 'repo-1', title, number: 7 }))

describe('IssueTitle', () => {
  it('links a reference in the title as a focusable button', () => {
    const html = render('Follow-up to #12')
    expect(html).toContain('<button')
    expect(html).toContain('#12')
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
