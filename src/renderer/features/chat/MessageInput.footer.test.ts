// #2982: the composer's bottom row is a left cluster (pickers, branch) and a right cluster (Pull, Attach, Voice, Send/Stop), with a rule above it.
// No jsdom: the composer renders to a string with the real stores.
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

import { TooltipProvider } from '@/components/ui/tooltip'
import { useSessionsStore } from '@/state'
import type { SessionSummary } from '../../../shared/ipc'
import { MessageInput } from './MessageInput'

function render(status: string): string {
  const patch = { sessions: [{ id: 's1', name: 'One', status } as SessionSummary] }
  useSessionsStore.setState(patch)
  Object.assign(useSessionsStore.getInitialState(), patch)
  const queued = { sessionId: 's1', chips: [], inFlight: new Map(), imageOnlyNames: undefined }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MessageInput, { sessionId: 's1', queued } as never)))
}

function endCluster(html: string): string {
  const start = html.indexOf('data-composer-cluster="end"')
  expect(start).toBeGreaterThan(-1)
  return html.slice(start)
}

beforeEach(() => {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [] })
})

describe('Feature: the composer button row', () => {
  it('Scenario: Given an idle Session, Then the row has a rule and Attach comes before Send, which is last', () => {
    const html = render('idle')
    expect(html).toMatch(/<div data-composer-row="true" class="[^"]*border-t/)
    const end = endCluster(html)
    expect(end.lastIndexOf('aria-label="')).toBe(end.indexOf('aria-label="Send message"'))
    expect(end.indexOf('aria-label="Attach files"')).toBeLessThan(end.indexOf('aria-label="Send message"'))
  })

  it('Scenario: Given an idle Session, Then Send is in the footer, not floating over the field', () => {
    const html = render('idle')
    expect(html.indexOf('aria-label="Send message"')).toBeGreaterThan(html.indexOf('data-composer-row'))
    expect(html).not.toContain('-translate-y-1/2')
  })

  it('Scenario: Given a running Session, Then Stop sits immediately before Send inside the right cluster', () => {
    const end = endCluster(render('working'))
    const stop = end.indexOf('aria-label="Stop"')
    const send = end.indexOf('aria-label="Send message"')
    expect(stop).toBeGreaterThan(end.indexOf('aria-label="Attach files"'))
    expect(stop).toBeLessThan(send)
  })

  it('Scenario: Then the pickers stay in the left cluster, before the right one', () => {
    const html = render('idle')
    expect(html.indexOf('data-composer-cluster="start"')).toBeLessThan(html.indexOf('data-composer-cluster="end"'))
    expect(endCluster(html)).not.toContain('data-composer-branch')
  })
})
