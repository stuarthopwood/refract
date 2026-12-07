import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestDetail } from '../../../shared/github'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { stackedPullRequests: boolean }) => unknown) => select({ stackedPullRequests: false })
}))

import { MergeCard, type MergeCardProps } from './MergeCard'
import { mergeCardStatus } from './merge-card-status'

const ACTOR = { login: 'octo', name: 'Octo Cat', kind: 'user', avatarUrl: null } as const

const DETAIL = {
  number: 7,
  state: 'open',
  mergeableState: 'mergeable',
  checkState: 'passed',
  checks: [{ name: 'build', outcome: 'successful', startedAt: null, completedAt: null, detailsUrl: null }],
  reviewDecision: 'approved',
  reviewerVerdicts: [{ reviewer: ACTOR, verdict: 'approved' }],
  behindBase: false,
  mergeDisabledReason: null,
  allowedMergeMethods: ['merge', 'squash'],
  viewerDefaultMergeMethod: 'squash',
  timeline: [],
  headSha: 'abc123'
} as unknown as PullRequestDetail

function render(detail: PullRequestDetail, overrides: Partial<MergeCardProps> = {}): string {
  const status = mergeCardStatus(detail)
  if (status === null) throw new Error('the fixture must be an open pull request')
  return renderToStaticMarkup(
    createElement(MergeCard, {
      repositoryId: 'repo-1',
      number: 7,
      detail,
      status,
      stacked: false,
      mergeDisabled: false,
      comments: createElement('p', null, 'the threads'),
      onMerge: () => undefined,
      onChanged: () => undefined,
      ...overrides
    })
  )
}

describe('MergeCard', () => {
  it('should render the status headline and reason from mergeCardStatus', () => {
    const status = mergeCardStatus(DETAIL)
    const html = render(DETAIL)
    expect(html).toContain(status?.headline)
    expect(html).toContain(status?.reason)
  })

  it('should render the Checks, Comments and Approvals columns', () => {
    const html = render(DETAIL)
    expect(html).toContain('Checks')
    expect(html).toContain('1 of 1 passing')
    expect(html).toContain('Comments')
    expect(html).toContain('Approvals')
    expect(html).toContain('1 of 1 approved')
  })

  it('should offer Merge but not Update branch when the head is not behind its base', () => {
    const html = render(DETAIL)
    expect(html).toContain('Squash and merge')
    expect(html).not.toContain('Update branch')
  })

  it('should offer Update branch when the head is behind its base', () => {
    expect(render({ ...DETAIL, behindBase: true })).toContain('Update branch')
  })

  it('should expand the Checks column by default when a check failed', () => {
    const failed = { ...DETAIL, checkState: 'failed', checks: [{ ...DETAIL.checks[0], outcome: 'failing' }] } as PullRequestDetail
    expect(render(failed)).toContain('aria-expanded="true"')
  })

  it('should keep the live region empty on the first render', () => {
    expect(render(DETAIL)).toMatch(/<div role="status" aria-live="polite" class="sr-only"><\/div>/)
  })
})
