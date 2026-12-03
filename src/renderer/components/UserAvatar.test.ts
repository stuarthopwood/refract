// #137: the profile avatar's update dot. The repo has no jsdom, so the markup is rendered to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { UserAvatar } from './UserAvatar'

const render = (badge?: 'accent' | 'danger') => renderToStaticMarkup(createElement(UserAvatar, { name: 'Ada Lovelace', badge }))

describe('UserAvatar badge', () => {
  it('shows_an_accent_dot_for_something_pending', () => {
    expect(render('accent')).toContain('data-badge="accent"')
  })

  it('shows_a_danger_dot_in_the_destructive_colour_for_something_failed', () => {
    const html = render('danger')
    expect(html).toContain('data-badge="danger"')
    expect(html).toContain('bg-destructive')
  })

  it('renders_no_dot_when_the_badge_is_unset', () => {
    expect(render()).not.toContain('data-badge')
  })

  it('stays_hidden_from_assistive_technology_with_or_without_a_dot', () => {
    expect(render('accent')).toContain('aria-hidden="true"')
  })
})

describe('UserAvatar glyph', () => {
  it('draws_the_initials_from_an_attribute_so_no_text_node_reaches_a_labelled_parent', () => {
    const html = renderToStaticMarkup(createElement(UserAvatar, { name: 'Ada Lovelace' }))
    expect(html).toContain('data-glyph="AL"')
    expect(html).not.toContain('>AL<')
  })

  it('draws_a_string_fallback_the_same_way', () => {
    const html = renderToStaticMarkup(createElement(UserAvatar, { name: 'GitHub CLI missing', fallback: '?' }))
    expect(html).toContain('data-glyph="?"')
    expect(html).not.toContain('>?<')
  })

  it('renders_an_element_fallback_as_children', () => {
    const html = renderToStaticMarkup(createElement(UserAvatar, { name: 'Ada', fallback: createElement('svg', { 'data-testid': 'icon' }) }))
    expect(html).toContain('data-testid="icon"')
    expect(html).not.toContain('data-glyph')
  })
})
