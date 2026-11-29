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
  it('renders_the_root_as_the_shared_card_with_the_strong_edge', () => {
    const root = rootTag(render())
    expect(root).toContain('data-slot="card"')
    expect(root).toContain('data-edge="strong"')
    expect(root).toContain('ring-border')
    expect(root).not.toContain('ring-elevated-edge')
  })

  it('labels_the_group_role_by_the_heading_inside_the_card', () => {
    const html = render()
    expect(rootTag(html)).toContain('role="group"')
    expect(rootTag(html)).toContain('aria-labelledby="sounds-heading"')
    expect(html.indexOf('<h3 id="sounds-heading"')).toBeGreaterThan(html.indexOf('>'))
  })

  it('keeps_the_description_inside_the_card', () => {
    const html = render({ description: 'A hint' })
    expect(html).toContain('A hint')
    expect(html.lastIndexOf('A hint')).toBeLessThan(html.lastIndexOf('</div>'))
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
    const stack = html.slice(html.indexOf('<div class="flex flex-col divide-y'))
    expect(stack).toContain('divide-y divide-divider')
    expect(stack).toContain('data-row')
  })
})
