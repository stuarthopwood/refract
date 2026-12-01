// The repo has no jsdom, so the rows render to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// `@/state` registers dev stores and listeners on `window` while it loads.
vi.hoisted(() => {
  const noop = (): void => undefined
  vi.stubGlobal('window', {
    addEventListener: noop,
    removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop })
  })
})
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAlertDismissStore, useMemoryStore, useSessionsStore } from '@/state'
import type { SessionSummary } from '../../../shared/ipc'
import { ProfileAlertRows } from './ProfileAlertRows'

// Server rendering reads each store's initial snapshot, so patch that too.
function patch<T extends object>(store: { setState(p: Partial<T>): void; getInitialState(): T }, values: Partial<T>): void {
  store.setState(values)
  Object.assign(store.getInitialState(), values)
}

function session(overrides: Partial<SessionSummary>): SessionSummary {
  return { id: 'a', status: 'idle', archivedAt: null, ...overrides } as SessionSummary
}

function render(sessions: SessionSummary[]): string {
  patch(useSessionsStore, { sessions })
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ProfileAlertRows)))
}

beforeEach(() => {
  patch(useMemoryStore, { warning: { low: true, freeBytes: 1, liveAgents: 3 } })
  patch(useAlertDismissStore, { memoryDismissed: false, ompVersionDismissed: false })
  patch(useSessionsStore, { sessions: [] })
})

describe('low-memory alert Triage button', () => {
  it('keeps the notice and its dismiss but has no Triage button when no Session is idle', () => {
    const html = render([])
    expect(html).toContain('Low memory')
    expect(html).toContain('Dismiss low memory alert')
    expect(html).not.toContain('Open memory triage')
  })

  it('shows the Triage button when one Session is idle', () => {
    const html = render([session({ id: 'a' })])
    expect(html).toContain('Open memory triage')
    expect(html).toContain('Dismiss low memory alert')
  })

  it('does not count archived or working Sessions', () => {
    const html = render([session({ id: 'a', archivedAt: '2026-11-12T00:00:00Z' }), session({ id: 'b', status: 'working' })])
    expect(html).not.toContain('Open memory triage')
  })
})
