// The repo has no jsdom, so the presentational button renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The rail pulls `sessionDisplay.tsx`, whose store barrel dev hook needs `window`.
vi.mock('@/state', () => ({ useSettingsStore: () => undefined }))
import { TooltipProvider } from '@/components/ui/tooltip'
import { RightPaneToggleButton, rightPaneToggleVerb } from './RightPaneToggle'

function render(open: boolean): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(RightPaneToggleButton, { open, onToggle: () => undefined })))
}

/** The tooltip is closed in static markup, so render the node the button hands to its tooltip. */
function tooltip(open: boolean): string {
  return renderToStaticMarkup(RightPaneToggleButton({ open, onToggle: () => undefined }).props.tooltip)
}

describe('RightPaneToggleButton', () => {
  it('Given the right pane open, Then the glyph is the close glyph and the tooltip says "Hide right pane" with Ctrl+Shift+B', () => {
    expect(render(true)).toContain('lucide-panel-right-close')
    const html = tooltip(true)
    expect(html).toContain('Hide right pane')
    expect(html).toContain('Ctrl+Shift+B')
  })

  it('Given the right pane closed, Then the glyph is the open glyph and the tooltip says "Show right pane" with Ctrl+Shift+B', () => {
    expect(render(false)).toContain('lucide-panel-right-open')
    const html = tooltip(false)
    expect(html).toContain('Show right pane')
    expect(html).toContain('Ctrl+Shift+B')
  })

  it('Given either state, Then the name stays "Right pane" and aria-expanded carries the state', () => {
    expect(render(true)).toContain('aria-label="Right pane"')
    expect(render(true)).toContain('aria-expanded="true"')
    expect(render(false)).toContain('aria-label="Right pane"')
    expect(render(false)).toContain('aria-expanded="false"')
    expect(render(false)).toContain('aria-keyshortcuts="Control+Shift+B"')
  })

  it('Given the verb helper, Then it names the action a click performs', () => {
    expect(rightPaneToggleVerb(true)).toBe('Hide right pane')
    expect(rightPaneToggleVerb(false)).toBe('Show right pane')
  })
})
