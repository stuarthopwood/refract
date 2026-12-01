// The repo has no jsdom, so the row renders to a string.
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AlertRow } from './AlertRow'

const noop = (): void => undefined

function render(withAction: boolean): string {
  const props = {
    containerRef: createRef<HTMLDivElement>(),
    label: 'Low memory',
    dismissAriaLabel: 'Dismiss low memory alert',
    onDismiss: noop,
    ...(withAction ? { action: { ref: createRef<HTMLButtonElement>(), label: 'Triage', ariaLabel: 'Open memory triage', onClick: noop } } : {})
  }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AlertRow, props)))
}

describe('AlertRow', () => {
  it('renders the action button and the dismiss button when an action is given', () => {
    const html = render(true)
    expect(html).toContain('Low memory')
    expect(html).toContain('aria-label="Open memory triage"')
    expect(html).toContain('>Triage<')
    expect(html).toContain('Dismiss low memory alert')
  })

  it('renders only the label and the dismiss button when the action is omitted', () => {
    const html = render(false)
    expect(html).toContain('Low memory')
    expect(html).not.toContain('Open memory triage')
    expect(html).not.toContain('>Triage<')
    expect(html).toContain('Dismiss low memory alert')
  })
})
