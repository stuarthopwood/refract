// #1864 (FR-254): a commit headline links through `RefText`; a comment or review body links through
// `rehypeItemRefs` in Markdown, so each reference renders exactly once and never twice.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PullRequestActor, TimelineEntry } from '../../../shared/github'
import type { Repository } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  usePinnedPanelsStore: { getState: () => ({}) },
  useSyntaxTheme: () => 'github-dark',
  useThemeKey: () => 'light',
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] }),
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))
vi.mock('./prImages', () => ({ PREVIEW_PROPS: {}, useAvatarDataUrl: () => null }))
vi.mock('./ThreadReply', () => ({ ThreadActions: () => null }))

import { CommentCard, CommitRow, ReviewCard } from './TimelineCards'

const AUTHOR: PullRequestActor = { login: 'octo', name: null, kind: 'user', avatarUrl: null }
const wrap = (child: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, child))
const count = (html: string, needle: string) => html.split(needle).length - 1

describe('CommitRow', () => {
  const commit = (message: string): Extract<TimelineEntry, { kind: 'commit' }> => ({
    kind: 'commit',
    sha: 'abcdef1234567',
    message,
    author: AUTHOR,
    committedAt: '2026-11-29T10:00:00Z'
  })

  it('links a reference in the headline', () => {
    const html = wrap(createElement(CommitRow, { repositoryId: 'repo-1', entry: commit('Fix crash (#12)\n\nBody mentions #99') }))
    expect(html).toContain('<button')
    expect(html).toContain('<span class="sr-only">#</span>12')
  })

  it('links only the headline, not the body lines', () => {
    const html = wrap(createElement(CommitRow, { repositoryId: 'repo-1', entry: commit('Fix crash\n\nBody mentions #99') }))
    expect(html).not.toContain('<button')
    expect(html).not.toContain('#99')
  })
})

describe('Markdown bodies in the timeline', () => {
  it('renders a comment reference once', () => {
    const entry: Extract<TimelineEntry, { kind: 'comment' }> = {
      kind: 'comment',
      id: 'c1',
      author: AUTHOR,
      body: 'See #12 for details.',
      createdAt: '2026-11-29T10:00:00Z',
      edited: false
    }
    const html = wrap(createElement(CommentCard, { repositoryId: 'repo-1', entry, viewerLogin: null }))
    expect(count(html, '<span class="sr-only">#</span>12')).toBe(1)
    expect(count(html, '<button')).toBe(1)
  })

  it('renders a review body reference once', () => {
    const entry: Extract<TimelineEntry, { kind: 'review' }> = {
      kind: 'review',
      review: {
        id: 'r1',
        author: AUTHOR,
        verdict: 'comment',
        body: 'Same as #12.',
        submittedAt: '2026-11-29T10:00:00Z',
        edited: false,
        findings: []
      }
    }
    const html = wrap(createElement(ReviewCard, { repositoryId: 'repo-1', entry, viewerLogin: null }))
    expect(count(html, '<span class="sr-only">#</span>12')).toBe(1)
    expect(count(html, '<button')).toBe(1)
  })
})
