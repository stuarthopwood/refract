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
  handOffReason,
  HAND_OFF_NOW_FAILURE_LABEL,
  LongConversationChipView,
  longConversationEntries,
  movesFocusToDismiss,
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
  errorReasonId: 'error-reason-id',
  bannerReasonId: 'banner-reason-id',
  onDismissError: () => {},
  onDismissBanner: () => {},
  onErrorFocusChange: () => {},
  ...extra
})

const markup = (detail: unknown): string => renderToStaticMarkup(createElement('div', null, detail as ReactElement))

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
  it('says "Long Conversation" from 300 calls and "Very long" from 500 when Automatic handoff is off', () => {
    expect(announcementFor(300, false)).toBe('Long Conversation, over 300 model calls. You can hand off to a fresh Conversation.')
    expect(announcementFor(499, false)).toMatch(/^Long Conversation, over 300/)
    expect(announcementFor(500, false)).toBe('Very long Conversation, over 500 model calls. Hand off to continue in a fresh Conversation.')
  })

  it('says Refract will hand off when the Session is idle once Automatic handoff is on and the count is at the threshold', () => {
    expect(announcementFor(500, true)).toBe(
      'This Conversation has reached 500 model calls. Refract will hand off to a fresh Conversation when the Session is idle.'
    )
    expect(announcementFor(512, true)).toContain('reached 512 model calls')
  })

  it('does not promise an automatic handoff before the threshold that triggers it', () => {
    expect(announcementFor(300, true)).toBe(announcementFor(300, false))
  })
})

describe('handOffReason', () => {
  it('has no reason for an idle Session', () => {
    expect(handOffReason('idle', false)).toBeNull()
  })

  it('says a handoff is in flight, whatever the status', () => {
    expect(handOffReason('idle', true)).toBe('Handing off…')
    expect(handOffReason('stopped', true)).toBe('Handing off…')
  })

  it('tells the user to restart a stopped Session', () => {
    expect(handOffReason('stopped', false)).toBe('Start the agent to hand off.')
  })

  it.each(['running', 'starting', undefined])('says the Session must be idle while it is %s', (status) => {
    expect(handOffReason(status, false)).toBe('Available when the Session is idle')
  })
})

describe('movesFocusToDismiss', () => {
  it('moves focus once the Session stopped, Hand off now held it and nothing else has focus', () => {
    expect(movesFocusToDismiss({ sessionStopped: true, heldFocus: true, focusIsOnPage: false })).toBe(true)
  })

  it('leaves focus alone when Hand off now did not hold it, the Session is running, or focus is elsewhere', () => {
    expect(movesFocusToDismiss({ sessionStopped: true, heldFocus: false, focusIsOnPage: false })).toBe(false)
    expect(movesFocusToDismiss({ sessionStopped: false, heldFocus: true, focusIsOnPage: false })).toBe(false)
    expect(movesFocusToDismiss({ sessionStopped: true, heldFocus: true, focusIsOnPage: true })).toBe(false)
  })
})

describe('LongConversationChipView', () => {
  const chip = (extra: Partial<Parameters<typeof LongConversationChipView>[0]> = {}): string =>
    renderToStaticMarkup(createElement(LongConversationChipView, { calls: 320, reason: null, disabled: false, reasonId: 'chip-reason', onHandOff: () => {}, ...extra }))

  it('shows the short visible count and a Hand off button named for the Conversation', () => {
    const html = chip()
    expect(html).toContain('title="Long Conversation, 320 calls"')
    expect(html).toMatch(/<span aria-hidden="true"[^>]*>Long Conversation, 320 calls<\/span>/)
    expect(html).toMatch(/<span class="sr-only">Long Conversation, 320 model calls<\/span>/)
    expect(html).toMatch(/<button[^>]*aria-label="Hand off this Conversation"[^>]*>Hand off<\/button>/)
  })

  it('keeps the reason out of the readout row but linked to the button', () => {
    const html = chip({ disabled: true, reason: 'Start the agent to hand off.' })
    expect(html).toContain('aria-describedby="chip-reason"')
    expect(html).toMatch(/<span id="chip-reason" class="sr-only">Start the agent to hand off\.<\/span>/)
    expect(html).toContain('aria-disabled="true"')
  })

  it('describes nothing when there is no reason', () => {
    expect(chip()).not.toContain('aria-describedby')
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
      title: 'Long Conversation, 500 calls',
      role: 'region',
      label: 'Long Conversation',
      slot: 'long-conversation-banner'
    })
    expect(entry?.actions?.map((a) => [a.label, a.variant, a.ariaLabel])).toEqual([
      ['Hand off', 'ghost', undefined],
      ['Dismiss', 'text', 'Dismiss long Conversation notice']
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
    expect(handOff).toMatchObject({ ariaDisabled: true, describedBy: 'banner-reason-id' })
    const detail = markup(entry?.detail)
    expect(detail).toContain('id="banner-reason-id"')
    expect(detail).toContain('Available when the Session is idle.')
  })

  it('has no description and no double stop for a reason ending in an ellipsis', () => {
    const idle = longConversationEntries(state())[0]
    expect(idle?.actions?.[0]).toMatchObject({ ariaDisabled: false, describedBy: undefined })
    const busy = longConversationEntries(state({ handOff: { disabled: true, reason: 'Handing off…', run: () => {} } }))[0]
    const detail = markup(busy?.detail)
    expect(detail).toContain('Handing off…<')
    expect(detail).not.toContain('….')
  })

  it('does not add a second stop to a reason that already ends in one', () => {
    const [entry] = longConversationEntries(state({ handOff: { disabled: true, reason: 'Start the agent to hand off.', run: () => {} } }))
    expect(markup(entry?.detail)).toContain('> Start the agent to hand off.<')
    expect(markup(entry?.detail)).not.toContain('..')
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
  const onDetail = 'Automatic handoff is on. Refract hands off to a fresh Conversation when the Session is idle, with a summary.'
  const stoodDownDetail = 'Automatic handoff is off for this Conversation after an error. Hand off now to continue in a fresh Conversation with a summary.'

  it('says "Automatic handoff is on" and keeps Hand off now before Dismiss when the setting is on', () => {
    const [entry, ...rest] = longConversationEntries(state({ autoHandoff: true }))
    expect(rest).toEqual([])
    expect(entry).toMatchObject({ id: 'long-conversation', severity: 'info', title: 'Long Conversation, 500 calls', role: 'region', slot: 'long-conversation-banner' })
    expect(markup(entry?.detail)).toBe(`<div>${onDetail}</div>`)
    expect(entry?.actions?.map((a) => [a.label, a.variant, a.ariaLabel])).toEqual([
      ['Hand off now', 'ghost', undefined],
      ['Dismiss', 'text', 'Dismiss long Conversation notice']
    ])
  })

  it('says automatic handoff is off for the Conversation once it has stood down after an error', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: true, stoodDown: true }))
    expect(markup(entry?.detail)).toBe(`<div>${stoodDownDetail}</div>`)
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Hand off now', 'Dismiss'])
  })

  it('keeps the setting-off text when the setting is off, even after a stand-down', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false, stoodDown: true }))
    expect(markup(entry?.detail)).toBe('<div>Hand off to continue in a fresh Conversation with a summary. Nothing is blocked.</div>')
  })

  it('keeps Hand off now working like Hand off: it runs the same callback and stays aria-disabled with its reason', () => {
    const run = vi.fn()
    const reason = 'Available when the Session is idle'
    const [entry] = longConversationEntries(state({ autoHandoff: true, handOff: { disabled: true, reason, run } }))
    expect(entry?.actions?.[0]).toMatchObject({ label: 'Hand off now', ariaDisabled: true, describedBy: 'banner-reason-id' })
    expect(markup(entry?.detail)).toContain(`id="banner-reason-id"> ${reason}.`)
    entry?.actions?.[0]?.onClick()
    expect(run).toHaveBeenCalledOnce()
  })

  it('shows no banner below 500 calls even with the setting on', () => {
    expect(longConversationEntries(state({ autoHandoff: true, calls: 499 }))).toEqual([])
  })

  it('renders the setting-off banner text and buttons with the Conversation capitalised', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false }))
    expect(entry?.title).toBe('Long Conversation, 500 calls')
    expect(markup(entry?.detail)).toBe('<div>Hand off to continue in a fresh Conversation with a summary. Nothing is blocked.</div>')
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Hand off', 'Dismiss'])
  })

  it('keeps today\'s reason markup when the setting is off', () => {
    const [entry] = longConversationEntries(state({ handOff: { disabled: true, reason: 'Available when the Session is idle', run: () => {} } }))
    expect(markup(entry?.detail)).toBe(
      '<div>Hand off to continue in a fresh Conversation with a summary. Nothing is blocked.<span id="banner-reason-id"> Available when the Session is idle.</span></div>'
    )
  })

  it('shows the failure error with a labelled Hand off now before Dismiss when the setting is on', () => {
    const run = vi.fn()
    const entries = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'The summary turn failed.', handOff: { disabled: false, reason: null, run } }))
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'handoff-error', severity: 'error', title: 'Hand off failed', detail: 'The summary turn failed.', role: 'alert', slot: 'handoff-error' })
    expect(entries[0]?.actions?.map((a) => [a.label, a.ariaLabel])).toEqual([
      ['Hand off now', HAND_OFF_NOW_FAILURE_LABEL],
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
    expect(entry?.actions?.[0]).toMatchObject({ label: 'Hand off now', ariaDisabled: true, describedBy: 'error-reason-id' })
  })

  it('separates the reason from an error that has no full stop', () => {
    const reason = 'Available when the Session is idle'
    const [entry] = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'It broke', handOff: { disabled: true, reason, run: () => {} } }))
    expect(markup(entry?.detail)).toBe(`<div>It broke.<span id="error-reason-id"> ${reason}.</span></div>`)
  })

  it('does not double the stop of an error that already ends in one', () => {
    const [entry] = longConversationEntries(
      state({ autoHandoff: true, calls: 10, error: 'It broke.', handOff: { disabled: true, reason: 'Handing off…', run: () => {} } })
    )
    expect(markup(entry?.detail)).toBe('<div>It broke.<span id="error-reason-id"> Handing off…</span></div>')
  })

  it('leaves the failure banner as it is today when the setting is off', () => {
    const [entry] = longConversationEntries(state({ autoHandoff: false, error: 'It broke' }))
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Dismiss'])
  })

  it('tells the failure banner and the Long Conversation banner apart: each keeps its own reason and its button points at it', () => {
    const handOff = { disabled: true, reason: 'Available when the Session is idle', run: () => {} }
    const [error, banner] = longConversationEntries(state({ autoHandoff: true, error: 'It broke', handOff }))
    expect(error?.actions?.[0]?.describedBy).toBe('error-reason-id')
    expect(banner?.actions?.[0]?.describedBy).toBe('banner-reason-id')
    expect(markup(error?.detail)).toContain('id="error-reason-id"')
    expect(markup(banner?.detail)).toContain('id="banner-reason-id"')
  })

  it.each([
    ['error alone, automatic', state({ autoHandoff: true, calls: 10, error: 'It broke' })],
    ['error and banner, automatic', state({ autoHandoff: true, error: 'It broke' })],
    ['error and banner, manual', state({ autoHandoff: false, error: 'It broke' })],
    ['banner, stood down', state({ autoHandoff: true, stoodDown: true })],
    ['stopped Session', state({ autoHandoff: true, error: 'It broke', sessionStopped: true })]
  ])('never leaves a button describedby id without its text in the same banner (%s)', (_name, base) => {
    const reasons = [
      { disabled: true, reason: 'Available when the Session is idle', run: () => {} },
      { disabled: true, reason: 'Start the agent to hand off.', run: () => {} },
      { disabled: true, reason: 'Handing off…', run: () => {} }
    ]
    for (const handOff of reasons) {
      for (const entry of longConversationEntries({ ...base, handOff })) {
        const html = markup(entry.detail)
        for (const action of entry.actions ?? []) {
          if (action.describedBy) expect(html).toContain(`id="${action.describedBy}"`)
        }
      }
    }
  })

  it('reports whether the failure banner\'s Hand off now holds focus, and ignores the Dismiss button', () => {
    const onErrorFocusChange = vi.fn()
    const [entry] = longConversationEntries(state({ autoHandoff: true, calls: 10, error: 'x', onErrorFocusChange }))
    const target = (label: string) => ({ target: { getAttribute: () => label }, relatedTarget: null }) as never
    entry?.onFocus?.(target(HAND_OFF_NOW_FAILURE_LABEL))
    expect(onErrorFocusChange).toHaveBeenLastCalledWith(true)
    entry?.onFocus?.(target('Dismiss handoff error'))
    expect(onErrorFocusChange).toHaveBeenLastCalledWith(false)
  })
})
