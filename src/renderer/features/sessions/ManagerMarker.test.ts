// FR-717: the Manager marker is words plus an icon, in the sidebar row (compact) and the chat header (focusable chip).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MANAGER_ACCESSIBLE_PART, ManagerMarker } from './ManagerMarker'

function render(props: { compact?: boolean; focusable?: boolean }): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ManagerMarker, props)))
}

describe('Feature: the Manager marker', () => {
  it('Scenario: Given the dense list row, Then the marker shows the word Manager and an icon hidden from assistive tech', () => {
    const html = render({ compact: true })
    expect(html).toContain('>Manager<')
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('Scenario: Given the dense list row, Then the marker is not itself a tab stop or a button', () => {
    const html = render({ compact: true })
    expect(html).not.toContain('tabindex')
    expect(html).not.toContain('<button')
  })

  it('Scenario: Given the chat header chip, Then it shows the word Manager with an icon and sits in the tab order', () => {
    const html = render({ focusable: true })
    expect(html).toContain('>Manager<')
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(html).toContain('tabindex="0"')
  })

  it('Scenario: Given the Manage sessions row, Then the chip shows the word but stays out of the tab order', () => {
    const html = render({})
    expect(html).toContain('>Manager<')
    expect(html).not.toContain('tabindex')
  })

  it('Scenario: Given a Manager row, Then its accessible name carries the word Manager', () => {
    expect(MANAGER_ACCESSIBLE_PART).toBe('Manager')
  })
})
