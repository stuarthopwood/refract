// A static render reads each zustand store's initial snapshot, so the stores are replaced by selector hooks over one mutable record.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as GoalStoreModule from '@/state/goal-store'
import { ComposerModePills } from './ComposerModePills'

const stores = vi.hoisted(() => ({
  sessions: [] as Record<string, unknown>[],
  approvalMode: 'ask',
  goal: undefined as Record<string, unknown> | undefined,
  prewalk: undefined as string | undefined
}))

vi.mock('@/state', () => ({
  notify: vi.fn(),
  useSessionsStore: (select: (state: unknown) => unknown) => select({ sessions: stores.sessions }),
  useSettingsStore: (select: (state: unknown) => unknown) => select({ settings: { approvalMode: stores.approvalMode }, setApprovalMode: vi.fn() })
}))
vi.mock('@/state/goal-store', async (importOriginal) => ({
  ...(await importOriginal<typeof GoalStoreModule>()),
  useGoalStore: (select: (state: unknown) => unknown) => select({ bySession: { s1: stores.goal } })
}))
vi.mock('@/state/prewalk-store', () => ({
  usePrewalkStore: (select: (state: unknown) => unknown) => select({ bySession: { s1: stores.prewalk } })
}))

function setSession(patch: Record<string, unknown>): void {
  stores.sessions = [{ id: 's1', status: 'idle', workingMode: 'interactive', launchedMode: 'ask', pendingMode: null, ...patch }]
}

function render(): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerModePills, { sessionId: 's1' })))
}

beforeEach(() => {
  setSession({})
  stores.approvalMode = 'ask'
  stores.goal = undefined
  stores.prewalk = undefined
})

describe('ComposerModePills with everything at its default', () => {
  it('renders neither the Approval nor the Goal and Prewalk pill, and no working-mode pill of its own', () => {
    const html = render()
    expect(html).not.toContain('working mode')
    expect(html).not.toContain('approval mode')
    expect(html).not.toContain('goal and prewalk')
  })
})

describe('the Approval pill', () => {
  it('shows when the launched mode is not the default', () => {
    setSession({ launchedMode: 'auto' })
    expect(render()).toContain('Auto, approval mode')
  })

  it('shows for a queued change and keeps the "after this turn" cue', () => {
    setSession({ pendingMode: 'edit-freely' })
    const html = render()
    expect(html).toContain('approval mode')
    expect(html).toContain('Edit freely after this turn')
  })

  it('follows the app-wide setting while the Session has no agent', () => {
    setSession({ status: 'stopped' })
    stores.approvalMode = 'auto'
    expect(render()).toContain('Auto, approval mode')
  })

  it.each(['director', 'away'])('stays hidden in %s mode even when changed', (workingMode) => {
    setSession({ workingMode, launchedMode: 'auto' })
    expect(render()).not.toContain('approval mode')
  })

  it.each(['plan', 'grill'])('shows in %s mode when changed', (workingMode) => {
    setSession({ workingMode, launchedMode: 'auto' })
    expect(render()).toContain('approval mode')
  })
})

describe('the Goal and Prewalk pill', () => {
  it.each(['interactive', 'plan', 'grill', 'director', 'away'])('stays for an armed prewalk in %s mode so it can be cancelled', (workingMode) => {
    setSession({ workingMode })
    stores.prewalk = 'armed'
    expect(render()).toContain('goal and prewalk')
  })

  it.each(['director', 'away'])('stays for a live goal in %s mode so Pause and Exit stay reachable', (workingMode) => {
    setSession({ workingMode })
    stores.goal = { status: 'active', objective: 'Ship it' }
    const html = render()
    expect(html).toContain('goal and prewalk')
    expect(html).toContain('Exit goal')
  })

  it('does not show for a completed goal', () => {
    stores.goal = { status: 'complete', objective: 'Ship it' }
    expect(render()).not.toContain('goal and prewalk')
  })

  it('mounts Approval before Goal, as the menu and FR-961 order them', () => {
    setSession({ launchedMode: 'auto' })
    stores.prewalk = 'armed'
    const html = render()
    expect(html).toContain('goal and prewalk')
    expect(html.indexOf('approval mode')).toBeLessThan(html.indexOf('goal and prewalk'))
  })

  it('does not announce at first render: the live region starts empty', () => {
    stores.prewalk = 'armed'
    expect(render()).toContain('<span role="status" class="sr-only"></span>')
  })
})
