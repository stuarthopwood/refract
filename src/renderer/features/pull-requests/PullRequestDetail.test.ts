// #1864 (FR-254): the detail title and description link `#123` through the repository, since the view has no Session.
// #1880 (FR-259, FR-264): the merge card shows for an open pull request only, above the description.
import { createElement } from 'react'
import type * as ReactModule from 'react'
import type * as PrImagesModule from './prImages'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestDetail as PullRequestDetailData } from '../../../shared/github'
import type { Repository } from '../../../shared/model'

// The loaded detail arrives through an effect that static rendering never runs, so the component's first
// `useState` (the detail) is seeded; every later hook is the real one.
const seed = vi.hoisted(() => ({ detail: null as unknown, calls: 0 }))
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  return { ...actual, useState: (initial: unknown) => (seed.detail !== null && seed.calls++ === 0 ? [seed.detail, () => undefined] : actual.useState(initial)) }
})
vi.mock('./useStack', () => ({ useStackPosition: () => null, useStackFeatureOn: () => false }))

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: { stackedPullRequests: boolean } }) => unknown) => select({ settings: { stackedPullRequests: false } }),
  useGhStackStore: (select: (state: { state: null }) => unknown) => select({ state: null }),
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useThemeKey: () => 'light',
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] }),
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))
vi.mock('./prImages', async (importOriginal) => ({ ...(await importOriginal<typeof PrImagesModule>()), resolvePullRequestImage: vi.fn() }))

const ACTOR = { login: 'octo', name: 'Octo Cat', kind: 'user', avatarUrl: null }
const OPEN_DETAIL = {
  number: 7,
  title: 'Add things',
  state: 'open',
  baseBranch: 'main',
  headBranch: 'feat/things',
  author: ACTOR,
  reviewers: [],
  reviewerVerdicts: [],
  reviewDecision: null,
  behindBase: false,
  assignees: [],
  labels: [],
  description: 'The description body',
  timeline: [],
  checkState: 'passed',
  checks: [],
  viewerLogin: 'octo',
  mergeableState: 'mergeable',
  reviewDisabledReason: null,
  mergeDisabledReason: null,
  allowedMergeMethods: ['merge', 'squash'],
  viewerDefaultMergeMethod: 'squash',
  additions: 1,
  deletions: 0,
  changedFilesCount: 1,
  files: [],
  url: 'https://github.com/me/app/pull/7',
  updatedAt: '2026-11-29T00:00:00Z',
  headSha: 'abc123',
  isFork: false,
  headRepositoryOwner: null
} as unknown as PullRequestDetailData

import { TooltipProvider } from '@/components/ui/tooltip'
import { PullRequestDescription, PullRequestDetail, PullRequestTitleText } from './PullRequestDetail'

function renderDetail(detail: PullRequestDetailData): string {
  seed.detail = detail
  seed.calls = 0
  try {
    return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PullRequestDetail, { repositoryId: 'repo-1', number: 7 })))
  } finally {
    seed.detail = null
  }
}

const renderTitle = (title: string) => renderToStaticMarkup(createElement(PullRequestTitleText, { title, number: 7, repositoryId: 'repo-1' }))
const renderDescription = (description: string) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PullRequestDescription, { number: 7, description, repositoryId: 'repo-1' })))

describe('PullRequestTitleText', () => {
  it('should link a reference in the title as a focusable button and keep the own number plain', () => {
    const html = renderTitle('Follow-up to #12')
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toContain('<span class="sr-only">#</span>12')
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
    expect(html).toContain('<span class="sr-only">#</span>12')
  })

  it('should leave a description with no reference unlinked', () => {
    expect(renderDescription('Nothing to link')).not.toContain('<button')
  })
})

describe('PullRequestDetail merge card', () => {
  it('should show the merge card above the description for an open pull request', () => {
    const html = renderDetail(OPEN_DETAIL)
    expect(html).toContain('data-slot="merge-card"')
    expect(html.indexOf('data-slot="merge-card"')).toBeLessThan(html.indexOf('The description body'))
  })

  it.each(['merged', 'closed'] as const)('should show no card for a %s pull request', (state) => {
    expect(renderDetail({ ...OPEN_DETAIL, state })).not.toContain('data-slot="merge-card"')
  })

  it('should keep Review in the header and leave Merge to the card', () => {
    const header = renderDetail(OPEN_DETAIL).split('data-slot="merge-card"')[0]
    expect(header).toContain('>Review<')
    expect(header).not.toMatch(/>(Squash and merge|Create a merge commit|Merge)</)
  })
})
