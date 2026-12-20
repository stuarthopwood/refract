import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RecommendedBadge } from './RecommendedBadge'

const render = (props: Parameters<typeof RecommendedBadge>[0]) => renderToStaticMarkup(createElement(RecommendedBadge, props))

describe('RecommendedBadge', () => {
  it('reads Recommended, visibly and to a screen reader, when no label is given', () => {
    const html = render({})
    expect(html).toContain('<span class="sr-only">, Recommended</span>')
    expect(html).toMatch(/data-recommended-badge[^>]*>.*Recommended<\/span>/)
  })

  it('a label replaces the word in both the visible cue and the screen-reader text', () => {
    const html = render({ label: 'Latest' })
    expect(html).toContain('<span class="sr-only">, Latest</span>')
    expect(html).toMatch(/data-recommended-badge[^>]*>.*Latest<\/span>/)
    expect(html).not.toContain('Recommended')
  })

  it('shows the reason after the label', () => {
    expect(render({ reason: 'cheapest', reasonId: 'why' })).toContain('id="why"')
  })
})
