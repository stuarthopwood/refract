import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ComposerFooter } from './ComposerBox'

function render(props: { rule?: boolean; className?: string } = {}): string {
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
    expect(html).toContain('border-[color-mix(in_oklab,var(--divider)_60%,transparent)]')
    expect(html).toContain('forced-colors:border-[CanvasText]')
    expect(html).toContain('px-2 pb-2')
  })

  it('keeps a caller\'s className last so it can override', () => {
    expect(render({ rule: true, className: 'justify-end' })).toMatch(/class="[^"]* justify-end"/)
  })
})
