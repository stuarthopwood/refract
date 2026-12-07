// #1864 (FR-255): the Git changes branch line shows a reference in the branch name as a link. Renders to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GitChangesHeader as GitChangesHeaderData, Repository } from '../../../../shared/model'

vi.mock('@/state', () => ({ usePinnedPanelsStore: { getState: () => ({}) } }))
// The button's own states are covered in `PullButton.test.ts`; here it is only a child that must be mounted.
vi.mock('./PullButton', () => ({ PullButton: vi.fn(() => null) }))
vi.mock('./PushButton', () => ({ PushButton: vi.fn(() => null) }))

import { GitChangesHeader } from './GitChangesHeader'
import { PullButton } from './PullButton'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
const header = (branch: string): GitChangesHeaderData => ({ branch, baseBranch: 'main', aheadBehind: { ahead: 2, behind: 1 } }) as GitChangesHeaderData
const render = (branch: string, repository: Repository | null = REPOSITORY) =>
  renderToStaticMarkup(createElement(GitChangesHeader, { header: header(branch), repository: repository ?? undefined, sessionId: 's1' }))

describe('GitChangesHeader references', () => {
  it('links_a_reference_in_the_branch_name_against_the_Project', () => {
    expect(render('fix #12 crash')).toMatch(/<button[^>]*>.*<span class="sr-only">#<\/span>12<\/span><\/button>/)
  })

  it('keeps_a_plain_branch_name_as_text_with_its_title', () => {
    const html = render('feature/login')
    expect(html).toContain('title="feature/login"')
    expect(html).not.toContain('<button')
  })

  it('leaves_a_bare_reference_as_text_when_the_Session_has_no_Project', () => {
    expect(render('fix #12 crash', null)).not.toContain('<button')
  })

  it('keeps_the_base_branch_and_ahead_behind_figure', () => {
    const html = render('fix #12 crash')
    expect(html).toContain('from main')
    expect(html).toContain('2 ahead, 1 behind')
  })

  it('mounts_Pull_for_the_Session', () => {
    vi.mocked(PullButton).mockClear()
    render('feature/login')
    expect(vi.mocked(PullButton).mock.calls[0]?.[0]).toEqual({ sessionId: 's1', branch: 'feature/login' })
  })
})
