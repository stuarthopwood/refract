// The mount order is the contract: working mode, then Goal and Prewalk, then Approval. A static render needs the stores' initial state only.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ComposerModePills } from './ComposerModePills'

// The factory is hoisted above the imports, so the store factory cannot be a static import here.
vi.mock('@/state', async () => {
  const { create } = await import('zustand')
  return {
    notify: vi.fn(),
    useSessionsStore: create(() => ({ sessions: [{ id: 's1', status: 'idle', workingMode: 'interactive' }] })),
    useSettingsStore: create(() => ({ settings: { approvalMode: 'ask' } }))
  }
})

describe('ComposerModePills', () => {
  it('mounts the Goal and Prewalk pill between the working-mode and Approval pills', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerModePills, { sessionId: 's1' })))
    const working = html.indexOf('working mode')
    const goal = html.indexOf('goal and prewalk')
    const approval = html.indexOf('approval mode')
    expect(working).toBeGreaterThanOrEqual(0)
    expect(goal).toBeGreaterThan(working)
    expect(approval).toBeGreaterThan(goal)
  })

  it('shows None for a Session OMP has said nothing about', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerModePills, { sessionId: 's1' })))
    expect(html).toContain('aria-label="None, goal and prewalk"')
  })
})
