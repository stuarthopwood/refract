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
import { useAlertDismissStore, useHealthStore, useMemoryStore, useSessionsStore, useUpdateStore } from '@/state'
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
  patch(useAlertDismissStore, { memoryDismissed: false, ompVersionDismissed: false, updateDismissedVersion: null })
  patch(useHealthStore, { ompVersionWarning: null })
  patch(useUpdateStore, { state: null })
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

  it('does not count archived, working, paused or stopped Sessions', () => {
    const html = render([
      session({ id: 'a', archivedAt: '2026-11-12T00:00:00Z' }),
      session({ id: 'b', status: 'working' }),
      session({ id: 'c', pause: 'paused' }),
      session({ id: 'd', status: 'stopped' })
    ])
    expect(html).not.toContain('Open memory triage')
    expect(html).toContain('Dismiss low memory alert')
  })

  it('toggles with the Sessions: gone when none is idle, back when one becomes idle again', () => {
    expect(render([session({ id: 'a' })])).toContain('Open memory triage')
    expect(render([session({ id: 'a', status: 'working' })])).not.toContain('Open memory triage')
    expect(render([session({ id: 'a' })])).toContain('Open memory triage')
  })
})

describe('other alert rows', () => {
  it('keeps the omp-version Check action with its dismiss while Triage is hidden', () => {
    patch(useHealthStore, { ompVersionWarning: { ok: true, warning: true, found: '18.9.0' } })
    const html = render([])
    expect(html).not.toContain('Open memory triage')
    expect(html).toContain('Open Health check')
    expect(html).toContain('Dismiss unverified version alert')
  })

  it('keeps the update row Update now action with its dismiss', () => {
    patch(useUpdateStore, { state: { version: 1, phase: 'downloaded', availableVersion: '1.4.0' } })
    const html = render([])
    expect(html).toContain('Update now')
    expect(html).toContain('Dismiss update notice')
  })
})
