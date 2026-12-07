// #1864 (FR-254, FR-258): the row is one button, so its title and number reference render as non-focusable
// spans. Rendered to a string (no jsdom); the click is checked on the element tree.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'

// Calling the component directly (to read its click handler) has no renderer to give `useId`.
vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof ReactModule>()), useId: () => 'row-id' }))
import type { Repository } from '../../../shared/model'
import type { PullRequestAcrossItem } from '../../../shared/ipc-pull-requests'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  usePinnedPanelsStore: { getState: () => ({}) },
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))

import { PullRequestRow } from './PullRequestRow'

const PULL_REQUEST: PullRequestAcrossItem = {
  repositoryId: 'repo-1',
  repositoryName: 'app',
  repository: 'me/app',
  number: 40,
  title: 'Fix the crash from #12',
  state: 'open',
  updatedAt: '2026-11-29T10:00:00Z',
  author: { login: 'octo', name: null, kind: 'user', avatarUrl: null }
}

const props = (onSelect = vi.fn()) => ({ pullRequest: PULL_REQUEST, selected: false, onSelect })

describe('PullRequestRow references', () => {
  it('renders the title reference as a non-focusable span with the type icon', () => {
    const html = renderToStaticMarkup(createElement(PullRequestRow, props()))
    expect(html).toContain('Fix the crash from ')
    expect(html).toMatch(/<span class="[^"]*underline[^"]*"[^>]*>[^]*<span class="sr-only">#<\/span>12<\/span>/)
  })

  it('nests no second interactive element inside the row button', () => {
    const html = renderToStaticMarkup(createElement(PullRequestRow, props()))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).not.toMatch(/<a[ >]|tabindex/i)
  })

  it('links the row number as a reference too', () => {
    const html = renderToStaticMarkup(createElement(PullRequestRow, props()))
    expect(html).toMatch(/underline[^>]*>[^]*<span class="sr-only">#<\/span>40<\/span>/)
  })

  it('runs the row action on click', () => {
    const onSelect = vi.fn()
    const row = PullRequestRow(props(onSelect)) as ReactElement<{ onClick(): void }>
    row.props.onClick()
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})
