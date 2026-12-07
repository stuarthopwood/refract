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

describe('DependencyLinks titles', () => {
  const details = { i1: { title: 'Build', complete: true }, i2: { title: 'Test' } }
  const renderTitled = (ids: string[]) => renderToStaticMarkup(createElement(DependencyLinks, { lead: 'Waits on', ids, details, onOpen: vi.fn() }))

  it('reads_a_titled_id_in_the_short_form_and_says_complete_in_words', () => {
    expect(visibleText(renderTitled(['i1', 'i2']))).toBe('Waits on #i1 Build, complete, #i2 Test')
  })

  it('names_the_button_with_the_title_and_the_state', () => {
    const html = renderTitled(['i1', 'i2'])
    expect(html).toContain('aria-label="Go to #i1 Build, complete"')
    expect(html).toContain('aria-label="Go to #i2 Test"')
  })

  it('shows_an_id_without_a_title_as_before', () => {
    const html = renderTitled(['i9'])
    expect(visibleText(html)).toBe('Waits on #i9')
    expect(html).toContain('aria-label="Go to #i9"')
  })

  it('still_opens_the_clicked_item_by_id', () => {
    const onOpen = vi.fn()
    const buttons = findButtons(DependencyLinks({ lead: 'Waits on', ids: ['i1', 'i2'], details, onOpen }))
    expect(buttons).toHaveLength(2)
    buttons[0]?.props.onClick()
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('i1')
  })

  it('lets_a_titled_link_wrap_but_not_a_bare_one', () => {
    expect(renderTitled(['i1'])).toContain('whitespace-normal')
    expect(render(['i1'])).not.toContain('whitespace-normal')
  })
})
