// The repo has no jsdom: the component is rendered to a string and the markup is asserted on.
import { createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TruncatedText } from './TruncatedText'
import { PersonaName, personaTooltip } from './PersonaName'

const render = (props: Parameters<typeof PersonaName>[0]) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PersonaName, props)))

describe('PersonaName', () => {
  it('shows the display name, the title in muted text, and keeps both in the DOM', () => {
    const html = render({ displayName: 'Priya Shah', title: 'Test lead', ompId: 'Flake2668' })
    expect(html).toContain('Priya Shah')
    expect(html).toMatch(/text-muted-foreground[^>]*>, Test lead</)
  })

  it('puts the OMP id in the tooltip next to the persona', () => {
    expect(personaTooltip({ displayName: 'Priya Shah', title: 'Test lead', ompId: 'Flake2668' })).toBe('Priya Shah, Test lead (OMP id: Flake2668)')
  })

  it('renders a plain name with no title and no OMP id for an agent without a persona', () => {
    const html = render({ displayName: 'GateA11y', ompId: 'GateA11y' })
    expect(html).toContain('GateA11y')
    expect(html).not.toContain('text-muted-foreground')
    expect(personaTooltip({ displayName: 'GateA11y' })).toBe('GateA11y')
  })

  // A persona with an OMP id always opens its name tooltip on focus, which keeps the glyph tooltip closed, so the footer carries what the glyph says.
  it('hands a tooltip footer to the always-on name tooltip', () => {
    const footer = 'Runs in the background (async task)'
    const element = PersonaName({ displayName: 'Priya Shah', title: 'Test lead', ompId: 'Flake2668', tooltipFooter: footer }) as ReactElement<{ tooltipFooter?: string; alwaysTooltip: boolean }>
    expect(isValidElement(element) && element.type === TruncatedText).toBe(true)
    expect(element.props.alwaysTooltip).toBe(true)
    expect(element.props.tooltipFooter).toBe(footer)
  })
})
