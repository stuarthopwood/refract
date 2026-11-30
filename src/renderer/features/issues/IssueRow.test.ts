// #1864 (FR-254, FR-258): the row's button holds the title and number references as non-focusable spans, so a
// click anywhere runs the row action. Rendered to a string (no jsdom); the click is checked on the element tree.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'

// Calling the component directly (to read its click handler) has no renderer to give `useId`.
vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof ReactModule>()), useId: () => 'row-id' }))
import type { IssueListItem } from '../../../shared/ipc-issues'
import type { Repository } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  usePinnedPanelsStore: { getState: () => ({}) },
  useRepositoriesStore: (select: (state: { repositories: Repository[] }) => unknown) => select({ repositories: [REPOSITORY] })
}))

import { IssueRow } from './IssueRow'

const ISSUE: IssueListItem = {
  repositoryId: 'repo-1',
  repositoryName: 'app',
  ownerRepo: 'me/app',
  number: 7,
  title: 'Duplicate of #12',
  state: 'OPEN',
  url: 'https://github.com/me/app/issues/7',
  labels: [],
  assignees: [],
  author: 'octo',
  commentCount: 0,
  updatedAt: '2026-11-29T10:00:00Z'
}

const props = (onSelect = vi.fn()) => ({ issue: ISSUE, selected: false, onSelect })

function findButton(node: ReactNode): ReactElement<{ onClick(): void }> | null {
  if (!isValidElement<{ children?: ReactNode; onClick?(): void }>(node)) return null
  if (node.type === 'button') return node as ReactElement<{ onClick(): void }>
  for (const child of Children.toArray(node.props.children)) {
    const found = findButton(child)
    if (found) return found
  }
  return null
}

describe('IssueRow references', () => {
  it('renders the title reference as a non-focusable span with the type icon', () => {
    const html = renderToStaticMarkup(createElement(IssueRow, props()))
    expect(html).toContain('Duplicate of ')
    expect(html).toMatch(/<span class="[^"]*underline[^"]*"[^>]*>[^]*<span class="sr-only">#<\/span>12<\/span>/)
  })

  it('nests no second interactive element inside the row button', () => {
    const html = renderToStaticMarkup(createElement(IssueRow, props()))
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).not.toMatch(/<a[ >]|tabindex/i)
  })

  it('runs the row action on click', () => {
    const onSelect = vi.fn()
    const button = findButton(IssueRow(props(onSelect)))
    expect(button).not.toBeNull()
    button?.props.onClick()
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})
