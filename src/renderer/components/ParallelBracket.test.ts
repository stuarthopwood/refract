import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ParallelBracket } from './ParallelBracket'

const render = (props: Record<string, unknown> = {}): string =>
  renderToStaticMarkup(createElement(ParallelBracket, { ids: ['i5', 'i6'], children: createElement('span', null, 'rows'), ...props }))

describe('ParallelBracket', () => {
  it('is_a_group_named_by_the_ids_and_is_not_a_tab_stop', () => {
    const html = render()
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Can run in parallel: #i5, #i6"')
    expect(html).not.toContain('tabindex')
  })

  it('shows_the_words_and_an_icon_hidden_from_assistive_tech_so_the_name_is_read_once', () => {
    const html = render()
    expect(html).toMatch(/<p aria-hidden="true"[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg><span[^>]*>Can run in parallel<\/span><\/p>/)
  })

  it('draws_a_rail_from_tokens_with_a_forced_colours_fallback', () => {
    const html = render()
    expect(html).toContain('border-s-2')
    expect(html).toContain('border-muted-foreground')
    expect(html).toContain('forced-colors:border-[CanvasText]')
  })

  it('keeps_the_rows_a_real_list_inside_a_group_that_is_not_the_list', () => {
    const html = render({ list: true })
    expect(html).toMatch(/^<div role="group" aria-label="Can run in parallel: #i5, #i6"/)
    expect(html).toMatch(/<ol><span>rows<\/span><\/ol>/)
    expect(html).not.toMatch(/<(?:ol|li)[^>]*aria-hidden/)
    expect(html).not.toMatch(/<ol[^>]*role=/)
  })

  it('drops_the_group_role_and_name_when_the_box_is_decoration', () => {
    const html = render({ decorative: true, showLabel: false })
    expect(html).toContain('aria-hidden="true"')
    expect(html).not.toContain('role=')
    expect(html).not.toContain('aria-label')
  })

  it('omits_the_visible_words_when_the_caller_says_them_elsewhere', () => {
    const html = render({ showLabel: false })
    expect(html).not.toContain('>Can run in parallel<')
    expect(html).toContain('aria-label="Can run in parallel: #i5, #i6"')
  })

  it('renders_its_children_and_passes_through_class_and_style', () => {
    const html = render({ className: 'absolute', style: { left: 4 } })
    expect(html).toContain('<span>rows</span>')
    expect(html).toContain('absolute')
    expect(html).toContain('left:4px')
  })
})
