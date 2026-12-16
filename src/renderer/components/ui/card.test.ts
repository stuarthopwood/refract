// #1874: Card's `edge` prop picks the ring colour and is exposed as `data-edge` (forced-colors keys off it).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Card, FORCED_COLORS_OUTLINE_CLASS } from './card'

const rootTag = (props: { edge?: 'subtle' | 'strong' | 'none' }): string => {
  const html = renderToStaticMarkup(createElement(Card, props))
  return html.slice(0, html.indexOf('>') + 1)
}

describe('Card edge', () => {
  it('defaults_to_the_subtle_elevated_edge', () => {
    const root = rootTag({})
    expect(root).toContain('data-edge="subtle"')
    expect(root).toContain('ring-elevated-edge')
    expect(root).not.toContain('ring-border')
  })

  it('renders_the_subtle_edge_when_asked', () => {
    const root = rootTag({ edge: 'subtle' })
    expect(root).toContain('data-edge="subtle"')
    expect(root).toContain('ring-elevated-edge')
    expect(root).not.toContain('ring-border')
  })

  it('renders_the_strong_edge_with_the_control_border_ring', () => {
    const root = rootTag({ edge: 'strong' })
    expect(root).toContain('data-edge="strong"')
    expect(root).toContain('ring-border')
    expect(root).not.toContain('ring-elevated-edge')
  })

  it('renders_the_none_edge_borderless_with_a_forced_colours_outline', () => {
    const root = rootTag({ edge: 'none' })
    expect(root).toContain('data-edge="none"')
    expect(root.split(/[ "]/)).toContain('ring-0')
    for (const token of FORCED_COLORS_OUTLINE_CLASS.split(' ')) expect(root.split(/[ "]/)).toContain(token)
    expect(root).not.toContain('ring-elevated-edge')
    expect(root).not.toContain('ring-border')
  })

  it('adds_no_forced_colours_outline_to_the_subtle_and_strong_edges', () => {
    expect(rootTag({ edge: 'subtle' })).not.toContain('forced-colors:outline')
    expect(rootTag({ edge: 'strong' })).not.toContain('forced-colors:outline')
  })
})
