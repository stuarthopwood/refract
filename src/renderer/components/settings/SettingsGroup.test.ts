// #1874 (FR-240): a Settings group is a raised card with its heading inside; groups are split by whitespace only.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingsGroup } from './SettingsGroup'

function render(props: { description?: string; headingId?: string } = {}): string {
  return renderToStaticMarkup(
    createElement(SettingsGroup, { title: 'Sounds', headingId: 'sounds-heading', ...props, children: createElement('div', { 'data-row': true }, 'row') })
  )
}

function rootTag(html: string): string {
  return html.slice(0, html.indexOf('>') + 1)
}

describe('SettingsGroup', () => {
  it('renders_the_root_as_the_shared_card_with_no_edge_on_the_sidebar_surface', () => {
    const root = rootTag(render())
    expect(root).toContain('data-slot="card"')
    expect(root).toContain('data-edge="none"')
    expect(root).toContain('ring-0')
    expect(root).toContain('bg-sidebar')
    expect(root).toContain('forced-colors:outline-1')
    expect(root).toContain('forced-colors:outline-[CanvasText]')
    expect(root).not.toContain('ring-border')
    expect(root).not.toMatch(/(^|[\s"])pb-0/)
  })

  it('labels_the_group_role_by_the_heading_inside_the_card', () => {
    const html = render()
    expect(rootTag(html)).toContain('role="group"')
    expect(rootTag(html)).toContain('aria-labelledby="sounds-heading"')
    expect(html.indexOf('<h3 id="sounds-heading"')).toBeGreaterThan(html.indexOf('>'))
  })

  it('describes_the_group_by_a_description_that_follows_the_heading', () => {
    const html = render({ description: 'A hint' })
    const descriptionId = /<p id="([^"]+)"[^>]*>A hint<\/p>/.exec(html)?.[1]
    expect(descriptionId).toBeDefined()
    expect(rootTag(html)).toContain(`aria-describedby="${descriptionId}"`)
    expect(html.indexOf('A hint')).toBeGreaterThan(html.indexOf('</h3>'))
  })

  it('omits_aria_describedby_without_a_description', () => {
    expect(rootTag(render())).not.toContain('aria-describedby')
  })

  it('places_the_heading_before_the_first_row', () => {
    const html = render()
    expect(html.indexOf('</h3>')).toBeGreaterThan(-1)
    expect(html.indexOf('</h3>')).toBeLessThan(html.indexOf('data-row'))
  })

  it('separates_groups_by_whitespace_with_no_divider_on_the_root', () => {
    const root = rootTag(render())
    expect(root).toContain('mb-6')
    expect(root).not.toContain('divide-')
    expect(root).not.toContain('border-t')
    expect(root).not.toContain('border-b')
  })

  it('keeps_the_row_divider_class_on_the_row_stack', () => {
    const html = render()
    const rowAt = html.indexOf('<div data-row')
    const stackStart = html.lastIndexOf('<div class="', rowAt)
    const stackTag = html.slice(stackStart, html.indexOf('>', stackStart) + 1)
    expect(rowAt).toBeGreaterThan(stackStart)
    expect(stackTag).toContain('divide-y')
    expect(stackTag).toContain('divide-divider')
  })
})
