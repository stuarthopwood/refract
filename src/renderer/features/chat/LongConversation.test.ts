import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

// The hooks' store and focus imports touch `window` at load; the pure builders under test need none of them.
vi.mock('@/state', () => ({ useSessionsStore: () => undefined }))
vi.mock('@/state/token-guard-calls-store', () => ({ useTokenGuardCallsStore: () => undefined }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: () => {} }))

import {
  announcementFor,
  crossedThreshold,
  longConversationEntries,
  showsLongConversationBanner,
  type LongConversationState
} from './LongConversation'
import { LONG_CONVERSATION_BANNER_REPEAT } from '../../../shared/tokenGuard'

const state = (extra: Partial<LongConversationState> = {}): LongConversationState => ({
  calls: 500,
  dismissedAt: null,
  error: null,
  autoHandoff: false,
  stoodDown: false,
  sessionStopped: false,
  handOff: { disabled: false, reason: null, run: () => {} },
  reasonId: 'reason-id',
  onDismissError: () => {},
  onDismissBanner: () => {},
  ...extra
})

describe('crossedThreshold', () => {
  it.each([
    [299, 300, true],
    [300, 301, false],
    [498, 499, false],
    [499, 500, true],
    [500, 499, false],
    [200, 600, true]
  ])('moving from %i to %i calls is %s', (was, calls, expected) => {
    expect(crossedThreshold(was, calls)).toBe(expected)
  })
})

describe('announcementFor', () => {
  it('says "Long conversation" from 300 calls and "Very long" from 500', () => {
    expect(announcementFor(300)).toMatch(/^Long conversation, over 300/)
    expect(announcementFor(499)).toMatch(/^Long conversation, over 300/)
    expect(announcementFor(500)).toMatch(/^Very long conversation, over 500/)
  })
})

describe('showsLongConversationBanner', () => {
  it('stays hidden below 500 calls and shows at 500 when never dismissed', () => {
    expect(showsLongConversationBanner(499, null)).toBe(false)
    expect(showsLongConversationBanner(500, null)).toBe(true)
  })

  it('stays hidden after a dismissal until the count has grown by the repeat step', () => {
    expect(showsLongConversationBanner(500, 500)).toBe(false)
    expect(showsLongConversationBanner(500 + LONG_CONVERSATION_BANNER_REPEAT - 1, 500)).toBe(false)
    expect(showsLongConversationBanner(500 + LONG_CONVERSATION_BANNER_REPEAT, 500)).toBe(true)
  })
})

describe('longConversationEntries', () => {
  it('has no entries below the banner threshold and with no error', () => {
    expect(longConversationEntries(state({ calls: 499 }))).toEqual([])
  })

  it('builds the info region entry with Hand off before Dismiss from 500 calls', () => {
    const [entry, ...rest] = longConversationEntries(state())
    expect(rest).toEqual([])
    expect(entry).toMatchObject({
      id: 'long-conversation',
      severity: 'info',
      title: 'Long conversation, 500 calls',
      role: 'region',
      label: 'Long conversation',
      slot: 'long-conversation-banner'
    })
    expect(entry?.actions?.map((a) => [a.label, a.variant, a.ariaLabel])).toEqual([
      ['Hand off', 'ghost', undefined],
      ['Dismiss', 'text', 'Dismiss long conversation notice']
    ])
  })

  it('hides the banner after a dismissal until the repeat boundary', () => {
    expect(longConversationEntries(state({ calls: 500 + LONG_CONVERSATION_BANNER_REPEAT - 1, dismissedAt: 500 }))).toEqual([])
    expect(longConversationEntries(state({ calls: 500 + LONG_CONVERSATION_BANNER_REPEAT, dismissedAt: 500 })).map((e) => e.id)).toEqual(['long-conversation'])
  })

  it('puts a Hand off error alone, as an alert, when below the banner threshold', () => {
    const entries = longConversationEntries(state({ calls: 10, error: 'It broke' }))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'handoff-error', severity: 'error', title: 'Hand off failed', detail: 'It broke', role: 'alert', slot: 'handoff-error' })
    expect(entries[0]?.actions).toMatchObject([{ label: 'Dismiss', ariaLabel: 'Dismiss handoff error', variant: 'text' }])
  })

  it('lists the error before the banner when both apply', () => {
    expect(longConversationEntries(state({ error: 'It broke' })).map((e) => e.id)).toEqual(['handoff-error', 'long-conversation'])
  })

  it('keeps Hand off focusable but aria-disabled, described by the reason', () => {
    const [entry] = longConversationEntries(state({ handOff: { disabled: true, reason: 'Available when the Session is idle', run: () => {} } }))
    const handOff = entry?.actions?.[0]
    expect(handOff).toMatchObject({ ariaDisabled: true, describedBy: 'reason-id' })
    const detail = renderToStaticMarkup(createElement('div', null, entry?.detail as ReactElement))
    expect(detail).toContain('id="reason-id"')
    expect(detail).toContain('Available when the Session is idle.')
  })

  it('has no description and no double stop for a reason ending in an ellipsis', () => {
    const idle = longConversationEntries(state())[0]
    expect(idle?.actions?.[0]).toMatchObject({ ariaDisabled: false, describedBy: undefined })
    const busy = longConversationEntries(state({ handOff: { disabled: true, reason: 'Handing off…', run: () => {} } }))[0]
    const detail = renderToStaticMarkup(createElement('div', null, busy?.detail as ReactElement))
    expect(detail).toContain('Handing off…<')
    expect(detail).not.toContain('….')
  })

  it('runs the matching callback from each button', () => {
    const run = vi.fn()
    const onDismissBanner = vi.fn()
    const onDismissError = vi.fn()
    const [error, banner] = longConversationEntries(state({ error: 'x', handOff: { disabled: false, reason: null, run }, onDismissBanner, onDismissError }))
    error?.actions?.[0]?.onClick()
    banner?.actions?.[0]?.onClick()
    banner?.actions?.[1]?.onClick()
    expect(onDismissError).toHaveBeenCalledOnce()
    expect(run).toHaveBeenCalledOnce()
    expect(onDismissBanner).toHaveBeenCalledOnce()
  })
})

describe('longConversationEntries with Automatic handoff', () => {
  const markup = (detail: unknown): string => renderToStaticMarkup(createElement('div', null, detail as ReactElement))
  const onDetail = 'Automatic handoff is on. Refract hands off to a fresh Conversation when the agent is idle, with a summary.'
  const stoodDownDetail = 'Automatic handoff stopped after an error. Hand off now to continue in a fresh Conversation with a summary.'

  it('says "Automatic handoff is on" and keeps Hand off now before Dismiss when the setting is on', () => {
    const [entry, ...rest] = longConversationEntries(state({ autoHandoff: true }))
    expect(rest).toEqual([])
    expect(entry).toMatchObject({ id: 'long-conversation', severity: 'info', title: 'Long conversation, 500 calls', role: 'region', slot: 'long-conversation-banner' })
    expect(markup(entry?.detail)).toBe(`<div>${onDetail}</div>`)
    expect(entry?.actions?.map((a) => [a.label, a.variant, a.ariaLabel])).toEqual([
      ['Hand off now', 'ghost', undefined],
      ['Dismiss', 'text', 'Dismiss long conversation notice']
    ])
  })

  it('says automatic handoff stopped after an error once it has stood down for the Conversation', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: true, stoodDown: true }))
    expect(markup(entry?.detail)).toBe(`<div>${stoodDownDetail}</div>`)
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Hand off now', 'Dismiss'])
  })

  it('keeps the setting-off text when the setting is off, even after a stand-down', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false, stoodDown: true }))
    expect(markup(entry?.detail)).toBe('<div>Hand off to continue in a fresh conversation with a summary. Nothing is blocked.</div>')
  })

  it('keeps Hand off now working like Hand off: it runs the same callback and stays aria-disabled with its reason', () => {
    const run = vi.fn()
    const reason = 'Available when the Session is idle'
    const [entry] = longConversationEntries(state({ autoHandoff: true, handOff: { disabled: true, reason, run } }))
    expect(entry?.actions?.[0]).toMatchObject({ label: 'Hand off now', ariaDisabled: true, describedBy: 'reason-id' })
    expect(markup(entry?.detail)).toContain(`id="reason-id"> ${reason}.`)
    entry?.actions?.[0]?.onClick()
    expect(run).toHaveBeenCalledOnce()
  })

  it('shows no banner below 500 calls even with the setting on', () => {
    expect(longConversationEntries(state({ autoHandoff: true, calls: 499 }))).toEqual([])
  })

  it('renders exactly today\'s banner text and buttons when the setting is off', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false }))
    expect(entry?.title).toBe('Long conversation, 500 calls')
    expect(markup(entry?.detail)).toBe('<div>Hand off to continue in a fresh conversation with a summary. Nothing is blocked.</div>')
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Hand off', 'Dismiss'])
  })

  it('keeps today\'s reason markup when the setting is off', () => {
    const [entry] = longConversationEntries(state({ handOff: { disabled: true, reason: 'Available when the Session is idle', run: () => {} } }))
    expect(markup(entry?.detail)).toBe(
      '<div>Hand off to continue in a fresh conversation with a summary. Nothing is blocked.<span id="reason-id"> Available when the Session is idle.</span></div>'
    )
  })

  it('shows the failure error with a labelled Hand off now before Dismiss when the setting is on', () => {
    const run = vi.fn()
    const entries = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'The summary turn failed.', handOff: { disabled: false, reason: null, run } }))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'handoff-error', severity: 'error', title: 'Hand off failed', detail: 'The summary turn failed.', role: 'alert', slot: 'handoff-error' })
    expect(entries[0]?.actions?.map((a) => [a.label, a.ariaLabel])).toEqual([
      ['Hand off now', 'Hand off now after the failure'],
      ['Dismiss', 'Dismiss handoff error']
    ])
    entries[0]?.actions?.[0]?.onClick()
    expect(run).toHaveBeenCalledOnce()
  })

  it('hides Hand off now on the failure banner while the Session is stopped', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'Restart the Session.', sessionStopped: true }))
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Dismiss'])
  })

  it('disables the failure banner\'s Hand off now while a handoff is running', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: true, error: 'x', handOff: { disabled: true, reason: 'Handing off…', run: () => {} } }))
    expect(entry?.actions?.[0]).toMatchObject({ label: 'Hand off now', ariaDisabled: true, describedBy: 'reason-id' })
  })

  it('separates the reason from an error that has no full stop', () => {
    const reason = 'Available when the Session is idle'
    const [entry] = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'It broke', handOff: { disabled: true, reason, run: () => {} } }))
    expect(markup(entry?.detail)).toBe(`<div>It broke.<span id="reason-id"> ${reason}.</span></div>`)
  })

  it('does not double the stop of an error that already ends in one', () => {
    const [entry] = longConversationEntries(
      state({ autoHandoff: true, calls: 10, error: 'It broke.', handOff: { disabled: true, reason: 'Handing off…', run: () => {} } })
    )
    expect(markup(entry?.detail)).toBe('<div>It broke.<span id="reason-id"> Handing off…</span></div>')
  })

  it('leaves the failure banner as it is today when the setting is off', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false, error: 'It broke' }))
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Dismiss'])
  })
})
