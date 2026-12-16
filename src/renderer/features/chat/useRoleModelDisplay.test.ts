// No jsdom: a probe component renders the hook's result to JSON against the stores' initial snapshots, which is all a server render reads.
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
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))

import { useModelRolesStore, useSessionsStore } from '@/state'
import { useRoleCycleStore } from './roleCycleStore'
import { useRoleModelDisplay } from './useRoleModelDisplay'

const SESSION = { id: 's1', status: 'idle', currentRole: 'default', pinned: false, lastModel: { provider: 'p', id: 'sonnet', name: 'Sonnet 5.5' } }

interface Probe {
  current: { role: string | null; pinned: boolean; model: string | null }
  shown: { role: string | null; pinned: boolean; model: string | null }
  queued: boolean
  stopped: boolean
}

function probe(session: Record<string, unknown> = {}, cycling?: string): Probe {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [{ ...SESSION, ...session }] })
  Object.assign(useRoleCycleStore.getInitialState(), {
    rolesBySession: { s1: [{ role: 'default', model: 'p/sonnet' }, { role: 'slow', model: 'p/opus' }] },
    cycling: { s1: cycling }
  })
  Object.assign(useModelRolesStore.getInitialState(), {
    catalogs: { chat: [{ provider: 'p', id: 'sonnet', name: 'Sonnet 5.5' }, { provider: 'p', id: 'opus', name: 'Opus 5.5' }, { provider: 'p', id: 'haiku', name: 'Haiku 5' }] }
  })
  function Probe() {
    const { current, shown, queued, stopped } = useRoleModelDisplay('s1')
    return createElement('output', { 'data-json': JSON.stringify({ current, shown, queued, stopped }) })
  }
  const html = renderToStaticMarkup(createElement(Probe))
  return JSON.parse(/data-json="([^"]*)"/.exec(html)![1]!.replaceAll('&quot;', '"')) as Probe
}

beforeEach(() => {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [] })
})

describe('useRoleModelDisplay', () => {
  it('shows the current role and is not queued when nothing waits', () => {
    const result = probe()
    expect(result.shown).toEqual(result.current)
    expect(result.shown).toMatchObject({ role: 'default', pinned: false, model: 'Sonnet 5.5' })
    expect(result.queued).toBe(false)
  })

  it('follows a pending role, with the model that role resolves to, and is queued', () => {
    const result = probe({ pendingSelection: { role: 'slow' } })
    expect(result.current.role).toBe('default')
    expect(result.shown).toMatchObject({ role: 'slow', pinned: false, model: 'Opus 5.5' })
    expect(result.queued).toBe(true)
  })

  it('follows a pending model as a pin, named from the catalog', () => {
    const result = probe({ pendingSelection: { model: { provider: 'p', modelId: 'haiku' } } })
    expect(result.shown).toMatchObject({ role: null, pinned: true, model: 'Haiku 5' })
    expect(result.current.pinned).toBe(false)
    expect(result.queued).toBe(true)
  })

  it('names a pending model the catalog does not know by its id', () => {
    expect(probe({ pendingSelection: { model: { provider: 'p', modelId: 'mystery' } } }).shown).toMatchObject({ pinned: true, model: 'mystery' })
  })

  it('leads with a Ctrl+R role before it is sent, without calling it queued', () => {
    const result = probe({}, 'slow')
    expect(result.shown).toMatchObject({ role: 'slow', model: 'Opus 5.5' })
    expect(result.queued).toBe(false)
  })

  it('lets a cycling role win over a pending one', () => {
    expect(probe({ pendingSelection: { model: { provider: 'p', modelId: 'haiku' } } }, 'slow').shown).toMatchObject({ role: 'slow', pinned: false })
  })

  it('reports a stopped Session', () => {
    expect(probe({ status: 'stopped' }).stopped).toBe(true)
  })
})
