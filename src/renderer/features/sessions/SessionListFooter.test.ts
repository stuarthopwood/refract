// No jsdom: both children are stubbed so the markup order and the container's spacing are what is asserted.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./CharacterSlot', () => ({ CharacterSlot: ({ placement }: { placement: string }) => createElement('div', { 'data-slot-stub': placement }) }))
vi.mock('./AddProjectMenu', () => ({ AddProjectMenu: () => createElement('button', { 'data-add-project': '' }) }))

import { SessionListFooter } from './SessionListFooter'

describe('SessionListFooter', () => {
  const html = renderToStaticMarkup(createElement(SessionListFooter))

  it('Given the footer, When rendered, Then the footer character slot comes above Add project', () => {
    expect(html.indexOf('data-slot-stub="footer"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-slot-stub="footer"')).toBeLessThan(html.indexOf('data-add-project'))
  })

  it('Given the footer, When rendered, Then the container adds no gap, so an empty character slot leaves no stray space', () => {
    expect(html).not.toMatch(/\bgap-\d/)
  })
})
