// #1864 (FR-255, FR-258): a row's branch is one non-interactive span, because the row is itself one button.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository } from '../../../shared/model'

vi.mock('@/state', () => ({ usePinnedPanelsStore: { getState: () => ({}) } }))

import { RowBranchText } from './SessionRowParts'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
const render = (branch: string, repository: Repository | null = REPOSITORY) =>
  renderToStaticMarkup(createElement(RowBranchText, { branch, repository: repository ?? undefined, sessionId: 's1' }))

describe('RowBranchText', () => {
  it('shows_a_reference_in_the_branch_with_no_second_interactive_element', () => {
    const html = render('fix #12 crash')
    expect(html).toContain('<span class="sr-only">#</span>12')
    expect(html).not.toMatch(/<button|<a[ >]|tabindex/i)
  })

  it('leaves_a_plain_branch_untouched', () => {
    expect(render('feature/login')).toBe('feature/login')
  })

  it('leaves_a_bare_reference_as_text_without_a_Project', () => {
    expect(render('fix #12 crash', null)).toBe('fix #12 crash')
  })
})
