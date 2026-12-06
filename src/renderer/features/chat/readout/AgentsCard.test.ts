import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { subagentSummary } from '../../subagents/viewModel/testFixtures'
import { AgentsCard } from './AgentsCard'
import type { SubagentCount } from './subagentDerive'

const COUNTS = { running: 2, finished: 0, failed: 0, exited: 0 } as unknown as SubagentCount

const render = (subagents: Parameters<typeof AgentsCard>[0]['subagents']) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AgentsCard, { subagents, counts: COUNTS, onOpenPanel: () => undefined })))

describe('AgentsCard names', () => {
  it('leads a persona with its display name and muted title, and an agent without one with its own name', () => {
    const html = render([
      subagentSummary({ id: 'a', name: 'Flake2668', nameOrTask: 'Flake2668', status: 'running', persona: { displayName: 'Priya Shah', title: 'Test lead' }, ompId: 'Flake2668' }),
      subagentSummary({ id: 'b', name: 'Gatekeeper', nameOrTask: 'Gatekeeper', status: 'running', persona: null, ompId: 'Gatekeeper' })
    ])
    expect(html).toContain('Priya Shah')
    expect(html).toMatch(/text-muted-foreground[^>]*>, Test lead</)
    expect(html).toContain('Gatekeeper')
    expect(html.match(/, Test lead/g)).toHaveLength(1)
  })
})
