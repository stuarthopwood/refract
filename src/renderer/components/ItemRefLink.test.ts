// Issue #1950 / #610: a ref link renders a neutral icon and starts no lookup until it is hovered,
// focused or clicked; a cached lookup shows the type at once. The repo has no jsdom, so it renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ItemCard } from '../../shared/ipc-item-refs'
import type { Repository } from '../../shared/model'

const mocks = vi.hoisted(() => {
  const state = {}
  const store = Object.assign((selector: (s: typeof state) => unknown) => selector(state), { getState: () => state })
  return { store }
})
const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository
vi.mock('@/state', () => ({ usePinnedPanelsStore: mocks.store }))

import { clearCardCache, lookupCard } from './itemCardCache'
import { ItemCardBody, ItemRefLink } from './ItemRefLink'

const CARD: ItemCard = {
  ownerRepo: 'me/app',
  number: 5,
  kind: 'issue',
  title: 'T',
  state: 'open',
  draft: false,
  url: 'https://github.com/me/app/issues/5',
  createdAt: '2026-11-01T00:00:00Z',
  authorLogin: 'me',
  avatarDataUrl: null,
  labels: [],
  baseRef: null,
  headRef: null,
  checks: null,
  reviewState: null
}
const lookup = vi.fn()
// `repository: null` is "no Project" (an `undefined` option would fall back to the default).
const render = (text: string, { streaming = false, nested = false, repository = REPOSITORY as Repository | null } = {}) =>
  renderToStaticMarkup(createElement(ItemRefLink, { text, repository: repository ?? undefined, sessionId: 'sess-1', streaming, nested }))

beforeEach(() => {
  clearCardCache()
  lookup.mockReset()
  vi.stubGlobal('window', { refract: { itemRefs: { lookup } } })
})
afterEach(() => vi.unstubAllGlobals())

describe('ItemRefLink render', () => {
  it('shows the neutral icon and starts no lookup before the link is used', () => {
    const html = render('#5')
    expect(html).toContain('data-item-type="unknown"')
    expect(lookup).not.toHaveBeenCalled()
  })

  it('shows the type icon at once for an item already looked up', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    await lookupCard({ repositoryId: 'repo-1', owner: null, repo: null, number: 5, inProject: true })
    expect(render('#5')).toContain('data-item-type="issue"')
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('stays inert text with no icon while streaming', () => {
    expect(render('#5', { streaming: true })).not.toContain('data-item-type')
  })

  it('adds the type word to the link name once the type is known, and not before', async () => {
    expect(render('#5')).not.toContain('Pull request')
    lookup.mockResolvedValue({ ok: true, value: { ...CARD, kind: 'pull-request' } })
    await lookupCard({ repositoryId: 'repo-1', owner: null, repo: null, number: 5, inProject: true })
    expect(render('#5')).toContain('<span class="sr-only">Pull request </span>')
  })

  it('renders only owner/repo#123 as a link with no Project, with no card and no lookup', () => {
    expect(render('#5', { repository: null })).toBe('#5')
    const html = render('other/lib#5', { repository: null })
    expect(html).toContain('<button')
    expect(html).toContain('other/lib#5')
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('ItemRefLink nested inside a button or link', () => {
  it('renders a span with the underline and icon cues, no tab stop and no second interactive element', () => {
    const html = render('#5', { nested: true })
    expect(html).toContain('<span')
    expect(html).toContain('underline')
    expect(html).toContain('data-item-type="unknown"')
    expect(html).not.toMatch(/<button|<a[ >]|tabindex/i)
  })
})

describe('ItemCardBody', () => {
  const body = (card: ItemCard) => renderToStaticMarkup(createElement(ItemCardBody, { card }))

  it('shows the Issue or Pull request type word in the card header', () => {
    expect(body(CARD)).toContain('Issue')
    expect(body({ ...CARD, kind: 'pull-request' })).toContain('Pull request')
  })

  // The state pill is the only element with a solid `bg-pr-*` fill; the header icon beside it is not.
  const pillIcon = (card: ItemCard) => /bg-pr-[a-z]+[^>]*><svg[^>]*class="([^"]*)"/.exec(body(card))?.[1]

  it.each([
    ['an open issue', CARD, 'lucide-circle-dot'],
    ['a closed issue', { ...CARD, state: 'closed' as const }, 'lucide-circle-check'],
    ['an open pull request', { ...CARD, kind: 'pull-request' as const }, 'lucide-git-pull-request'],
    ['a draft pull request', { ...CARD, kind: 'pull-request' as const, draft: true }, 'lucide-git-pull-request-draft'],
    ['a merged pull request', { ...CARD, kind: 'pull-request' as const, state: 'merged' as const }, 'lucide-git-merge']
  ])('shows the %s icon on its pill (#2469)', (_name, card, expected) => {
    expect(pillIcon(card)).toContain(expected)
  })

  it('never puts a pull-request icon on an issue pill (#2469)', () => {
    expect(pillIcon(CARD)).not.toContain('git-pull-request')
  })

  it('uses the same icon in the header and the pill for a closed issue (#2469)', () => {
    const closed = { ...CARD, state: 'closed' as const }
    expect(body(closed)).toContain('lucide-circle-check')
    expect(body(closed)).not.toContain('lucide-circle-dot')
  })

  it('renders labels as text and omits the list for an unlabelled item', () => {
    const html = body({ ...CARD, labels: ['bug', 'help wanted', '<b>x</b>'] })
    expect(html).toContain('aria-label="Labels"')
    expect(html).toContain('>bug<')
    expect(html).toContain('>help wanted<')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(body(CARD)).not.toContain('Labels')
  })

  it('renders checks and review state as words for a pull request', () => {
    const pull = { ...CARD, kind: 'pull-request' as const }
    expect(body({ ...pull, checks: 'failing', reviewState: 'changes-requested' })).toMatch(/Checks failed.*Changes requested/)
    expect(body({ ...pull, checks: 'passing', reviewState: 'approved' })).toMatch(/Checks passed.*Approved/)
    expect(body({ ...pull, checks: 'pending', reviewState: 'review-required' })).toMatch(/Checks running.*Review required/)
  })

  it('shows only the status GitHub reports, and none for an issue', () => {
    const pull = { ...CARD, kind: 'pull-request' as const }
    expect(body({ ...pull, reviewState: 'approved' })).not.toContain('Checks')
    expect(body({ ...pull, checks: 'passing' })).not.toContain('Approved')
    expect(body(pull)).not.toMatch(/Checks|Approved|Review required|Changes requested/)
    expect(body({ ...CARD, checks: 'passing', reviewState: 'approved' })).not.toMatch(/Checks|Approved/)
  })
})
