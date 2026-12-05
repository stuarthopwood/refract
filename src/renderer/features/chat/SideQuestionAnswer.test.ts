// FR-712, FR-718: a Manager's side-question answer renders as its own block outside the transcript, and the
// transcript list is not touched. No jsdom, so it renders to a string; server rendering reads each store's
// initial snapshot, so state goes there too.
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

import { useSideChatStore, useTranscriptStore } from '@/state'
import type { SideChatRecord } from '../../../shared/frames'
import { SideQuestionAnswer } from './SideQuestionAnswer'

const record = (patch: Partial<SideChatRecord>): SideChatRecord => ({ id: 'r1', topicId: 'r1', question: 'why did it pick that?', status: 'complete', answer: 'Because the cache was cold.', ...patch }) as SideChatRecord

function render(records: SideChatRecord[]): string {
  const bySession = { m1: { records, activeTopicRecordId: undefined, running: false, loaded: true, loadError: false } }
  Object.assign(useSideChatStore.getInitialState(), { bySession })
  return renderToStaticMarkup(createElement(SideQuestionAnswer, { sessionId: 'm1' }))
}

beforeEach(() => {
  Object.assign(useSideChatStore.getInitialState(), { bySession: {} })
})

describe('Feature: a Manager side-question answer', () => {
  it('Scenario: Given no side question yet, Then nothing renders', () => {
    expect(render([])).toBe('')
  })

  it('Scenario: Given an answered question, Then a labelled block shows the question and the answer', () => {
    const html = render([record({})])
    expect(html).toContain('aria-label="Side question answer"')
    expect(html).toContain('why did it pick that?')
    expect(html).toContain('Because the cache was cold.')
  })

  it('Scenario: Given several records, Then only the latest is shown', () => {
    const html = render([record({}), record({ id: 'r2', topicId: 'r2', question: 'and the tests?', answer: 'Untouched.' })])
    expect(html).toContain('and the tests?')
    expect(html).not.toContain('why did it pick that?')
  })

  it('Scenario: Given a running question with no text yet, Then it says Thinking', () => {
    expect(render([record({ status: 'running', answer: '' })])).toContain('Thinking…')
  })

  it('Scenario: Given a failed question, Then the error is shown in words with an icon', () => {
    const html = render([record({ status: 'error', answer: undefined, error: 'Model unavailable.' })])
    expect(html).toContain('Model unavailable.')
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('Scenario: Given a cancelled or interrupted question, Then the state is named in words', () => {
    expect(render([record({ status: 'cancelled', answer: undefined })])).toContain('Cancelled.')
    expect(render([record({ status: 'interrupted', answer: undefined })])).toContain('Interrupted.')
  })

  it('Scenario: Given the answer renders, Then it offers no steering action and the transcript list is unchanged', () => {
    const items = [{ id: 't1', kind: 'user', text: 'hello' }]
    useTranscriptStore.setState({ bySession: { m1: { items: items as never, receivedAt: {}, generation: 1 } } })
    const before = useTranscriptStore.getState().bySession
    const html = render([record({})])
    expect(html).not.toMatch(/Send to|Steer|Inject/i)
    expect(useTranscriptStore.getState().bySession).toBe(before)
    expect(useTranscriptStore.getState().bySession.m1?.items).toBe(items)
  })

  it('Scenario: Given any state, Then a polite status region names it and the scroll section is focusable', () => {
    const html = render([record({ status: 'running', answer: '' })])
    expect(html).toMatch(/<p role="status"[^>]*>Thinking…<\/p>/)
    expect(html).toMatch(/<section[^>]*tabindex="0"/)
    expect(render([record({})])).toMatch(/role="status"[^>]*>Answer ready\./)
  })
})
