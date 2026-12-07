// Renders the presentational half to a string (no jsdom); the container reads the store barrel, which the view does not need.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useGitChangesStore: () => undefined }))
import { TooltipProvider } from '@/components/ui/tooltip'
import { PushButtonView } from './PushButton'

function render(props: Partial<Parameters<typeof PushButtonView>[0]> = {}): string {
  const full = { label: 'Push', ariaLabel: 'Push feat/x', description: 'Push 2 commits on feat/x to its upstream', busy: false, inert: false, onPush: () => undefined, ...props }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(PushButtonView, full)))
}

describe('PushButtonView', () => {
  it('Given a live button, When rendered, Then it is not aria-disabled and carries its name and description', () => {
    const html = render()
    expect(html).not.toContain('aria-disabled="')
    expect(html).toContain('aria-label="Push feat/x"')
    expect(html).toContain('Push 2 commits on feat/x to its upstream')
  })

  it('Given an inert button, When rendered, Then it stays focusable but is aria-disabled with its reason described', () => {
    const html = render({ inert: true, description: 'Nothing to push: this branch is level with its upstream' })
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain('aria-describedby=')
    expect(html).toContain('Nothing to push: this branch is level with its upstream')
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/)
  })

  it('Given a force push on offer, When rendered, Then the label and accessible name say Force push', () => {
    const html = render({ label: 'Force push', ariaLabel: 'Force push feat/x' })
    expect(html).toContain('Force push</button>')
    expect(html).toContain('aria-label="Force push feat/x"')
  })

  it('Given a push running, When rendered, Then it is busy and the label reads Pushing…', () => {
    const html = render({ busy: true, inert: true, label: 'Pushing…' })
    expect(html).toContain('Pushing…')
    expect(html).not.toContain('aria-label=')
  })
})
