// #1864: `RefText` is the one renderer of references in plain strings. Renders to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Repository } from '../../shared/model'

vi.mock('@/state', () => ({ usePinnedPanelsStore: { getState: () => ({}) } }))

import { RefText, RefTextPlain } from './RefText'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
const render = (props: Partial<Parameters<typeof RefText>[0]> & { text: string }) =>
  renderToStaticMarkup(createElement(RefText, { repository: REPOSITORY, ...props }))

describe('RefText', () => {
  it('links #123 against the Project', () => {
    const html = render({ text: 'Fix #12 now' })
    expect(html).toContain('<button')
    expect(html).toContain('<span class="sr-only">#</span>12')
    expect(html.startsWith('Fix ')).toBe(true)
    expect(html.endsWith(' now')).toBe(true)
  })

  it('links owner/repo#123', () => {
    expect(render({ text: 'see other/lib#7' })).toContain('other/lib#7</button>')
  })

  it('returns a string with no reference untouched', () => {
    expect(render({ text: 'nothing to link' })).toBe('nothing to link')
  })

  it('returns the string untouched when plain', () => {
    expect(render({ text: 'Fix #12', plain: true })).toBe('Fix #12')
  })

  it('returns the string untouched inside a monospace or editable boundary', () => {
    const html = renderToStaticMarkup(createElement(RefTextPlain, null, createElement(RefText, { text: 'git revert #12', repository: REPOSITORY })))
    expect(html).toBe('git revert #12')
  })

  it('leaves a bare #123 as text with no repository but still links owner/repo#123', () => {
    expect(render({ text: 'Fix #12', repository: undefined })).toBe('Fix #12')
    expect(render({ text: 'other/lib#7', repository: undefined })).toContain('<button')
  })

  it('renders a non-interactive span when nested in a row', () => {
    const html = render({ text: 'Fix #12', nested: true })
    expect(html).not.toMatch(/<button|<a[ >]|tabindex/i)
    expect(html).toContain('<span class="sr-only">#</span>12')
  })
})
