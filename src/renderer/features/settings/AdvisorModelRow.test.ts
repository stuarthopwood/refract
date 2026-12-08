// The repo has no jsdom, so the row renders to a string with the store's selectors driven from a plain state object.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useTokenGuardStore } from '@/state/token-guard-store'
import { markupText } from './markupText'
import { AdvisorModelRow } from './AdvisorModelRow'

// The real store wires itself to `window` at import time, which this node-environment suite lacks.
vi.mock('@/state/token-guard-store', () => ({ useTokenGuardStore: vi.fn() }))

function renderRow(state: { values?: Record<string, unknown>; defaults?: Record<string, unknown> }): string {
  const full = { values: {}, defaults: {}, loaded: true, load: vi.fn(), set: vi.fn(), reset: vi.fn(), saves: {}, ...state }
  vi.mocked(useTokenGuardStore).mockImplementation(((select: (s: typeof full) => unknown) => select(full)) as never)
  return renderToStaticMarkup(
    createElement(AdvisorModelRow, { description: 'Reviews the work.', roles: {}, catalog: [], catalogError: undefined, selectedProvider: null, announcePolite: () => {} })
  )
}

describe('AdvisorModelRow when no advisor is chosen (#2631)', () => {
  it('says it uses Slow when on, not a Refract default, when nothing is stored and the backend has no default', () => {
    const text = markupText(renderRow({}))
    expect(text).toContain('Uses Slow when on')
    expect(text).not.toContain("Refract's default")
  })

  it('shows a stored advisor, not Off', () => {
    const text = markupText(renderRow({ values: { 'modelRoles.advisor': 'anthropic/opus' } }))
    expect(text).toContain('opus')
    expect(text).not.toMatch(/\bOff\b/)
  })
})
