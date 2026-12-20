// The repo has no jsdom, so the stack renders to a string and the markup is asserted on; the ordering logic is tested on `collectBanners`.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), refract: {}, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, removeEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, createElement: () => ({ style: {}, setAttribute: noop }), documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('requestAnimationFrame', () => 0)
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))
vi.mock('@/hooks/useWindowVisible', () => ({ useWindowVisible: () => true }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { EMPTY_READOUT, useReadoutStore, useSessionsStore, useSettingsStore } from '@/state'
import { ComposerAboveStack } from './ComposerAboveStack'
import { ComposerStatusLine } from './ComposerStatusLine'

const SESSION = 's1'
const QUEUED = { sessionId: SESSION, chips: [] } as never

beforeEach(() => {
  const readout = {
    ...EMPTY_READOUT,
    latestIntent: 'Reading config',
    todoPhases: [{ name: 'Build', pendingCount: 1 }],
    todoTree: [{ name: 'Build', tasks: [{ content: 'Write the parser', status: 'in_progress' as const }] }]
  }
  const settings = useSettingsStore.getInitialState().settings
  // A server render reads only the stores' initial snapshots, and `setState` would run the settings store's DOM side effects.
  Object.assign(useSessionsStore.getInitialState(), { sessions: [{ id: SESSION, status: 'working' }] })
  Object.assign(useReadoutStore.getInitialState(), { bySession: { [SESSION]: { readout, subagents: [] } } })
  Object.assign(useSettingsStore.getInitialState(), { settings: { ...settings, sessionReadout: { ...settings.sessionReadout, 'current-work': true } } })
})

const wrap = (element: ReactElement): string => renderToStaticMarkup(createElement(TooltipProvider, null, element))

/** Every id an `aria-controls` or `aria-describedby` names must exist in the same markup. */
function danglingReferences(html: string): string[] {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]))
  const refs = [...html.matchAll(/aria-(?:controls|describedby)="([^"]+)"/g)].flatMap((match) => (match[1] ?? '').split(/\s+/))
  return refs.filter((ref) => !ids.has(ref))
}

describe('the agent having a todo list', () => {
  it('adds no pinned panel or Task n of m line above the composer', () => {
    const html = wrap(createElement(ComposerAboveStack, { sessionId: SESSION, stoppedBarAllowed: true, queued: QUEUED }))
    expect(html).toContain('Reading config')
    expect(html).not.toMatch(/Task \d+ of \d+|Up next|Write the parser/)
    expect(danglingReferences(html)).toEqual([])
  })

  it('adds no todo pill to the readout row, and nothing in it points at a missing id', () => {
    const html = wrap(createElement(ComposerStatusLine, { sessionId: SESSION, textareaRef: { current: null } }))
    expect(html).not.toMatch(/todo|Task \d+ of \d+|Up next/i)
    expect(danglingReferences(html)).toEqual([])
  })
})
