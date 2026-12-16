// #2982: Pull lives in the composer's right cluster, so the branch label no longer renders it; both read the same branch.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), refract: {}, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, removeEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, createElement: () => ({ style: {}, setAttribute: noop }), documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
})
vi.mock('@/features/right-pane/git-changes/PullButton', () => ({ PullButton: vi.fn(() => createElement('i', { 'data-pull-stub': '' })) }))

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))
import { TooltipProvider } from '@/components/ui/tooltip'
import { PullButton } from '@/features/right-pane/git-changes/PullButton'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import { ComposerBranchLabel, ComposerPullButton } from './ComposerBranchLabel'

function setBranch(name: string | null): void {
  const branch = name === null ? null : { name, detached: false }
  const bySession = { s1: { ...EMPTY_READOUT_ENTRY, readout: { ...EMPTY_READOUT_ENTRY.readout, branch } } }
  useReadoutStore.setState({ bySession })
  Object.assign(useReadoutStore.getInitialState(), { bySession })
}

const render = (component: typeof ComposerBranchLabel) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(component, { sessionId: 's1' })))

beforeEach(() => {
  vi.mocked(PullButton).mockClear()
  setBranch(null)
})

describe('ComposerBranchLabel and ComposerPullButton', () => {
  it('Scenario: Given a branch, Then the label shows it with its accessible name and no Pull', () => {
    setBranch('feat/x')
    const html = render(ComposerBranchLabel)
    expect(html).toContain('aria-label="Branch: feat/x. Open Git changes panel"')
    expect(html).not.toContain('data-pull-stub')
  })

  it('Scenario: Given a branch, Then ComposerPullButton mounts Pull for that branch in the composer look', () => {
    setBranch('feat/x')
    expect(render(ComposerPullButton)).toContain('data-pull-stub')
    expect(vi.mocked(PullButton).mock.calls[0]?.[0]).toEqual({ sessionId: 's1', branch: 'feat/x', appearance: 'composer' })
  })

  it('Scenario: Given no readable branch, Then neither renders', () => {
    expect(render(ComposerBranchLabel)).toBe('')
    expect(render(ComposerPullButton)).toBe('')
  })
})
