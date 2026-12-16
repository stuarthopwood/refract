// FR-712, FR-718: the side chat of a Manager offers no way to steer or send into its main chat; an ordinary Session keeps both.
// No jsdom: the panel renders to a string with the real stores.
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
import { useSessionsStore, useSideChatStore } from '@/state'
import type { SessionSummary } from '../../../../shared/ipc'
import { SideChatPanel } from './SideChatPanel'

// Server rendering reads the stores' initial snapshots, so the seeded state goes there too.
function render(manager: boolean): string {
  const sessions = { sessions: [{ id: 's1', name: 'One', status: 'idle', manager } as SessionSummary] }
  const record = { id: 'r1', topicId: 'r1', status: 'complete' as const, question: 'what next?', answer: 'Try this: <inject>Run the tests</inject>' }
  const sideChat = { bySession: { s1: { records: [record], activeTopicRecordId: undefined, running: false, loaded: true, loadError: false } }, steerBySession: {}, injectedBySession: {} }
  useSessionsStore.setState(sessions)
  Object.assign(useSessionsStore.getInitialState(), sessions)
  useSideChatStore.setState(sideChat as never)
  Object.assign(useSideChatStore.getInitialState(), sideChat)
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SideChatPanel, { sessionId: 's1', onSend: async () => undefined })))
}

beforeEach(() => {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [] })
  Object.assign(useSideChatStore.getInitialState(), { bySession: {}, steerBySession: {}, injectedBySession: {} })
})

describe('Feature: a Manager side chat never steers or injects into the main chat', () => {
  it('Scenario: Given a Manager, Then there is no Steer toggle and no inject button, but the block stays copyable', () => {
    const html = render(true)
    expect(html).not.toContain('aria-label="Steer"')
    expect(html).not.toContain('Inject into main session')
    expect(html).not.toContain('Alt+I')
    expect(html).toContain('Copy steering prompt')
  })

  it('Scenario: Given an ordinary Session, Then the Steer toggle and the inject button are offered', () => {
    const html = render(false)
    expect(html).toContain('aria-label="Steer"')
    expect(html).toContain('Inject into main session')
    expect(html).toContain('Alt+I')
  })
})

describe('Feature: the side chat composer footer matches the main composer', () => {
  it.each([true, false])('Scenario: Given a Session with manager=%s, Then its footer row is drawn under the rule and holds Clear thread', (manager) => {
    const html = render(manager)
    const row = html.slice(html.indexOf('data-composer-row'))
    expect(row).toContain('border-t border-[color-mix(in_oklab,var(--divider)_60%,transparent)]')
    expect(row).toContain('aria-label="Clear thread"')
  })
})
