// FR-712, FR-713, FR-715: the strip above a Manager's composer. No jsdom, so it renders to a string; server
// rendering reads each store's initial snapshot, so state goes there too.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), refract: {}, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))

import { useDraftStore } from '@/state'
import { SIDE_QUESTION_LABEL, TELL_DIRECTOR_LABEL } from './composer-mode'
import { ManagerComposerBar } from './ManagerComposerBar'

function render(draft: string): string {
  const patch = { bySession: draft === '' ? {} : { m1: { ...useDraftStore.getInitialState().bySession.m1, text: draft } } }
  Object.assign(useDraftStore.getInitialState(), patch)
  return renderToStaticMarkup(createElement(ManagerComposerBar, { sessionId: 'm1' }))
}

beforeEach(() => {
  Object.assign(useDraftStore.getInitialState(), { bySession: {} })
})

describe('Feature: the Manager composer strip', () => {
  it('Scenario: Given any draft, Then the mode name shows as text beside an icon, never colour alone', () => {
    const html = render('')
    expect(html).toMatch(new RegExp(`<svg[^>]*aria-hidden="true"[^>]*>(?:(?!</svg>)[\\s\\S])*</svg><span class="truncate">${SIDE_QUESTION_LABEL}</span>`))
  })

  it('Scenario: Given an empty draft, Then Tell the Director is aria-disabled so it stays focusable and says why it is idle', () => {
    const html = render('   ')
    expect(html).toContain(TELL_DIRECTOR_LABEL)
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain(' disabled=""')
  })

  it('Scenario: Given a typed instruction, Then Tell the Director is enabled', () => {
    const html = render('Stop touching the schema.')
    expect(html).toContain(TELL_DIRECTOR_LABEL)
    expect(html).toContain('aria-disabled="false"')
  })
})
