import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ComposerFooter } from './ComposerBox'

function render(props: { rule?: boolean; className?: string; end?: string } = {}): string {
  return renderToStaticMarkup(createElement(ComposerFooter, { ...props, children: 'row' }))
}

describe('ComposerFooter', () => {
  it('renders exactly the classes it did before `rule` existed when the prop is absent', () => {
    expect(render()).toBe('<div data-composer-row="true" class="flex flex-wrap items-center gap-2 px-2 pb-2">row</div>')
    expect(render({ rule: false })).toBe(render())
  })

  it('draws a top rule inside the box with a forced-colours fallback when `rule` is set', () => {
    const html = render({ rule: true })
    expect(html).toContain('border-t')
    expect(html).toContain('border-composer-rule')
    expect(html).toContain('forced-colors:border-[CanvasText]')
    expect(html).toContain('px-2 pb-2')
  })

  it('keeps a caller\'s className last so it can override', () => {
    expect(render({ rule: true, className: 'justify-end' })).toMatch(/class="[^"]* justify-end"/)
  })

  it('puts `children` in a truncating left cluster and `end` in a right cluster that never shrinks, in DOM order, only when `end` is given', () => {
    const html = render({ end: 'buttons' })
    expect(html).toContain('<div data-composer-cluster="start" class="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center gap-2">row</div>')
    expect(html).toContain('<div data-composer-cluster="end" class="ml-auto flex max-w-full shrink-0 items-center gap-2 self-end">buttons</div>')
    expect(html.indexOf('row')).toBeLessThan(html.indexOf('buttons'))
    expect(render()).not.toContain('data-composer-cluster')
  })

  it('caps the end cluster at the row width so a long inline alert wraps instead of running past the composer edge (R7)', () => {
    const tokens = (/data-composer-cluster="end" class="([^"]*)"/.exec(render({ end: 'buttons' }))?.[1] ?? '').split(' ')
    expect(tokens).toContain('shrink-0')
    expect(tokens).toContain('max-w-full')
  })
})
