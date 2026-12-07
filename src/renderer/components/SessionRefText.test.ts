// #1864 (FR-256): under RefTextPlain a SessionRefText stays text. Renders to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({}))

import { RefTextPlain } from './RefText'
import { SessionRefText } from './SessionRefText'

describe('SessionRefText', () => {
  it('should render #12 as plain text with no link inside RefTextPlain', () => {
    const html = renderToStaticMarkup(createElement(RefTextPlain, null, createElement(SessionRefText, { text: '#12', sessionId: 's1' })))
    expect(html).toBe('#12')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('item-ref')
  })
})
