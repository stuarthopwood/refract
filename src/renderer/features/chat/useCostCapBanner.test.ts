import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The hook's readout, focus and announcer imports touch `window` at load; the builders under test need none of them.
vi.mock('@/state', () => ({ EMPTY_READOUT_ENTRY: {}, useReadoutStore: () => undefined }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: vi.fn() }))
vi.mock('./chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: () => undefined }))

import { markupText } from '../settings/markupText'
import { raiseProblem } from './CostCapRaise'
import { costCapEntry, markRaised, raisedAnnouncement, syncRaised, type RaisedState } from './useCostCapBanner'

describe('costCapEntry', () => {
  it('is absent until a prompt was refused', () => {
    expect(costCapEntry(undefined, false, () => {})).toBeNull()
    expect(costCapEntry(false, false, () => {})).toBeNull()
  })

  it('is absent once the cap was raised, though the readout flag stays until the next agent start', () => {
    expect(costCapEntry(true, true, () => {})).toBeNull()
  })

  it('says memory extraction is neither counted nor refused and that no restart is needed', () => {
    const entry = costCapEntry(true, false, () => {})
    expect(entry).toMatchObject({ id: 'cost-cap', severity: 'warning', role: 'region', slot: 'cost-cap-banner' })
    const text = markupText(renderToStaticMarkup(createElement('div', null, entry?.detail)))
    expect(text).toContain('Memory extraction is neither counted nor refused')
    expect(text).toContain('no restart')
  })

  it('offers the raise as a labelled amount field and a button', () => {
    const html = renderToStaticMarkup(createElement('div', null, costCapEntry(true, false, () => {})?.detail))
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>New cap in US dollars/)
    expect(markupText(html)).toContain('Raise cap')
    expect(html).toContain('<form aria-label="Raise spend cap"')
    // WCAG 2.5.3: the accessible name must contain the visible text, so the button carries no override.
    expect(html).not.toMatch(/<button[^>]*aria-label/)
    expect(html).toMatch(/<span role="status" class="sr-only"><\/span>/)
  })
})

describe('raisedAnnouncement', () => {
  it('states the new cap with cents and what to do next', () => {
    expect(raisedAnnouncement(25)).toBe('Spend cap raised to $25.00. Send the prompt again.')
  })
})

describe('the raise answers only the refusals it saw', () => {
  const shown = (state: RaisedState): boolean => costCapEntry(true, state.raised, () => {}) !== null

  it('shows the banner again when a refusal follows a raise, though the cap flag never cleared', () => {
    let state = syncRaised({ raised: false, count: 0 }, 1)
    expect(shown(state)).toBe(true)
    state = markRaised(state)
    expect(shown(syncRaised(state, 1))).toBe(false)
    state = syncRaised(state, 2)
    expect(shown(state)).toBe(true)
  })

  it('shows the banner for a refusal after the next agent start cleared the count', () => {
    const raised = markRaised(syncRaised({ raised: false, count: 0 }, 1))
    const cleared = syncRaised(raised, 0)
    expect(syncRaised(cleared, 1).raised).toBe(false)
  })
})

describe('raiseProblem', () => {
  it('accepts an amount above the current cap, or any valid amount while the cap is unknown', () => {
    expect(raiseProblem('25', 10)).toBeNull()
    expect(raiseProblem('12.50', undefined)).toBeNull()
  })

  it('refuses an amount that does not raise the cap, naming the current cap', () => {
    expect(raiseProblem('10', 10)).toBe('Enter more than the current cap of $10.00.')
    expect(raiseProblem('5', 10)).toBe('Enter more than the current cap of $10.00.')
  })

  it('asks for an amount when the field is empty and rejects what the backend would refuse', () => {
    expect(raiseProblem('', 10)).toBe('Enter the new cap in dollars.')
    expect(raiseProblem('0', 10)).toMatch(/from 0\.01 to 1,000,000/)
    expect(raiseProblem('abc', undefined)).toMatch(/from 0\.01 to 1,000,000/)
  })
})
