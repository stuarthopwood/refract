// The repo has no jsdom, so the header renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PanelSectionHeader } from './PanelSectionHeader'

const render = (props: Parameters<typeof PanelSectionHeader>[0]): string => renderToStaticMarkup(createElement(PanelSectionHeader, props))

describe('PanelSectionHeader', () => {
  it('tints with muted at default density and separates by tint, never a border', () => {
    const html = render({ start: 'a.ts' })
    expect(html).toContain('bg-muted')
    expect(html).toContain('px-4 py-2')
    expect(html).not.toContain('border')
    expect(html).not.toContain('font-code')
  })

  it.each([
    ['viewer', 'bg-viewer-tint'],
    ['card', 'bg-chat-card-bg']
  ] as const)('paints the %s tone instead of the muted tint', (tone, tint) => {
    const html = render({ start: 'x', tone })
    expect(html).toContain(tint)
    expect(html).not.toContain('bg-muted')
  })

  it('uses the tighter padding and code font for a compact mono header', () => {
    const html = render({ start: 'src/a.ts', density: 'compact', mono: true })
    expect(html).toContain('px-2 py-1')
    expect(html).not.toContain('px-4')
    expect(html).toContain('font-code')
  })

  it('truncates the start slot and keeps the end slot from shrinking', () => {
    const html = render({ start: 'a.ts', end: '+1 -2' })
    expect(html).toMatch(/<div class="min-w-0 flex-1 truncate">a\.ts<\/div>/)
    expect(html).toMatch(/<div class="flex shrink-0 items-center gap-2">\+1 -2<\/div>/)
  })

  it('renders only the end slot when start is null, so it stays at the left edge', () => {
    const html = render({ start: null, end: 'stats' })
    expect(html).not.toContain('min-w-0 flex-1')
    expect(html).toContain('stats')
  })

  it('lets a caller name the slot and add classes', () => {
    const html = render({ start: 'x', 'data-slot': 'diff-fallback-header', className: 'extra' })
    expect(html).toContain('data-slot="diff-fallback-header"')
    expect(html).not.toContain('data-slot="panel-section-header"')
    expect(html).toContain('extra')
  })
})
