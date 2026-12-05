// FR-713: a Manager's composer names its mode in words (label, accessible name, placeholder); colour is never the only cue.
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
import { SIDE_QUESTION_LABEL } from './composer-mode'
import { MessageInput } from './MessageInput'

// Server rendering reads the store's initial snapshot, so the Session goes there too.
function render(manager: boolean): string {
  const patch = { sessions: [{ id: 's1', name: 'One', status: 'idle', manager } as SessionSummary] }
  useSessionsStore.setState(patch)
  Object.assign(useSessionsStore.getInitialState(), patch)
  const queued = { sessionId: 's1', chips: [], inFlight: new Map(), imageOnlyNames: undefined }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MessageInput, { sessionId: 's1', queued } as never)))
}

beforeEach(() => {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [] })
})

describe('Feature: a Manager composer says it asks without steering', () => {
  it('Scenario: Given a Manager, Then the label is visible text in the strip above the box, with an icon, not colour alone', () => {
    const html = render(true)
    expect(html).toMatch(new RegExp(`<svg[^>]*aria-hidden="true"[^>]*>(?:(?!</svg>)[\\s\\S])*</svg><span class="truncate">${SIDE_QUESTION_LABEL}</span>`))
  })

  it('Scenario: Given a Manager, Then the textarea accessible name carries the label', () => {
    expect(render(true)).toContain(`aria-label="${SIDE_QUESTION_LABEL}"`)
  })

  it('Scenario: Given a Manager with an empty draft, Then the placeholder names the mode and drops the command and Markdown hints', () => {
    const html = render(true)
    expect(html).toContain(`<span class="min-w-0 truncate">${SIDE_QUESTION_LABEL}</span>`)
    expect(html).not.toContain('Message the agent')
    expect(html).not.toContain('<span class="min-w-0 truncate">for commands</span>')
  })

  it('Scenario: Given a normal Session, Then no side-question label or Tell the Director button shows', () => {
    const html = render(false)
    expect(html).not.toContain(SIDE_QUESTION_LABEL)
    expect(html).not.toContain('Tell the Director')
  })

  it('Scenario: the sr-only hint offers slash commands to a normal Session but not to a Manager', () => {
    expect(render(false)).toContain('Type slash for commands.')
    const html = render(true)
    expect(html).toContain('Esc clears the draft. Markdown is supported.')
    expect(html).not.toContain('Type slash for commands')
  })
})
