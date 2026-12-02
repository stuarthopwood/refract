// The repo has no jsdom, so the header renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PanelSectionHeader } from './PanelSectionHeader'

const render = (props: Parameters<typeof PanelSectionHeader>[0]): string => renderToStaticMarkup(createElement(PanelSectionHeader, props))

describe('PanelSectionHeader', () => {
  it('renders no start div when start is null, so the end slot stays at the left edge', () => {
    const html = render({ start: null, end: 'stats' })
    expect(html).not.toContain('min-w-0 flex-1')
    expect(html).toContain('stats')
  })

  it('truncates the start slot and keeps the end slot from shrinking', () => {
    const html = render({ start: 'a.ts', end: '+1 -2' })
    expect(html).toMatch(/<div class="min-w-0 flex-1 truncate">a\.ts<\/div>/)
    expect(html).toMatch(/<div class="flex shrink-0 items-center gap-2">\+1 -2<\/div>/)
  })

  it('lets a caller name the slot and add classes', () => {
    const html = render({ start: 'x', 'data-slot': 'diff-fallback-header', className: 'extra' })
    expect(html).toContain('data-slot="diff-fallback-header"')
    expect(html).not.toContain('data-slot="panel-section-header"')
    expect(html).toContain('extra')
  })
})
