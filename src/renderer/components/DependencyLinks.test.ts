import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DependencyLinks } from './DependencyLinks'

const render = (ids: string[]) => renderToStaticMarkup(createElement(DependencyLinks, { lead: 'Waiting on', ids, onOpen: vi.fn() }))

// Reads the text a browser would show by dropping everything between a `<` and its `>`; a character scan, not a regex, so no partial tag survives.
function visibleText(html: string): string {
  let out = ''
  let inTag = false
  for (const ch of html) {
    if (ch === '<') inTag = true
    else if (ch === '>') inTag = false
    else if (!inTag) out += ch
  }
  return out
}

// The function component returns plain elements, so its buttons can be found and clicked without a DOM.
function findButtons(node: ReactNode): ReactElement<{ onClick: () => void; 'aria-label': string }>[] {
  const found: ReactElement<{ onClick: () => void; 'aria-label': string }>[] = []
  const visit = (child: ReactNode) => {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void; 'aria-label'?: string }>(child)) return
    if (typeof child.props.onClick === 'function') found.push(child as ReactElement<{ onClick: () => void; 'aria-label': string }>)
    Children.forEach(child.props.children, visit)
  }
  visit(node)
  return found
}

describe('DependencyLinks', () => {
  it('reads_as_one_comma_separated_line_of_hash_ids', () => {
    expect(visibleText(render(['i2', 'i3']))).toBe('Waiting on #i2, #i3')
  })

  it('makes_each_id_a_button_that_names_its_item', () => {
    const html = render(['i2', 'i3'])
    expect(html.match(/<button/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Go to #i2"')
    expect(html).toContain('aria-label="Go to #i3"')
  })

  it('opens_the_item_that_was_clicked', () => {
    const onOpen = vi.fn()
    const buttons = findButtons(DependencyLinks({ lead: 'Waiting on', ids: ['i2', 'i3'], onOpen }))
    expect(buttons).toHaveLength(2)
    buttons[1]?.props.onClick()
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('i3')
  })

  it('renders_nothing_without_ids', () => {
    expect(render([])).toBe('')
  })
})
