import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ log: [] as string[], setManualOpen: vi.fn(), ranges: [] as unknown[] }))
vi.mock('@/state/stage-toggle-store', () => ({
  useStageToggleStore: {
    getState: () => ({
      setManualOpen: (sessionId: string, rowId: string, open: boolean) => {
        calls.log.push('open')
        calls.setManualOpen(sessionId, rowId, open)
      }
    })
  }
}))
vi.mock('../jumpTopInset', () => ({ jumpTopInset: () => 40 }))
vi.mock('./findDom', () => ({
  getPane: () => {
    calls.log.push('pane')
    return pane
  },
  mountedRows: () => new Map([['row-1', row]]),
  renderedRanges: () => {
    calls.log.push('ranges')
    return calls.ranges
  }
}))
import { revealMatchWhenLanded, type RevealTarget } from './revealMatch'

const viewport = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 500 }) }
const pane = { querySelector: () => viewport } as unknown as HTMLElement
let landed = true
const row = { hasAttribute: () => landed } as unknown as HTMLElement
const offscreenRange = { getBoundingClientRect: () => ({ top: 700, bottom: 720 }) }

const target = (over: Partial<RevealTarget> = {}): RevealTarget => ({
  sessionId: 's1',
  messageId: 'row-1',
  ordinal: 0,
  query: 'needle',
  matchCase: false,
  immediate: true,
  ...over
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) })
  calls.log = []
  landed = true
  calls.setManualOpen.mockClear()
  calls.ranges = []
  viewport.scrollTop = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('revealMatchWhenLanded', () => {
  it('scrolls_a_mounted_match_below_the_find_bar_without_opening_anything', () => {
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target())
    expect(calls.setManualOpen).not.toHaveBeenCalled()
    expect(viewport.scrollTop).toBe(660)
  })

  it('opens_the_collapsed_row_before_it_looks_for_the_match_text', () => {
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target({ revealToggleId: 'tool:abc' }))
    expect(calls.setManualOpen).toHaveBeenCalledExactlyOnceWith('s1', 'tool:abc', true)
    expect(calls.log.indexOf('open')).toBeLessThan(calls.log.indexOf('ranges'))
  })

  it('keeps_polling_until_the_opened_body_mounts_then_scrolls_to_the_match', () => {
    revealMatchWhenLanded(target({ revealToggleId: 'tool:abc' }))
    expect(viewport.scrollTop).toBe(0)
    calls.ranges = [offscreenRange]
    vi.advanceTimersByTime(80)
    expect(viewport.scrollTop).toBe(660)
    expect(calls.setManualOpen).toHaveBeenCalledTimes(1)
  })

  it('gives_up_when_the_opened_body_never_mounts', () => {
    revealMatchWhenLanded(target({ revealToggleId: 'tool:abc' }))
    vi.advanceTimersByTime(3200)
    const settled = calls.log.length
    vi.advanceTimersByTime(1000)
    expect(calls.log.length).toBe(settled)
    expect(viewport.scrollTop).toBe(0)
  })

  it('stops_at_the_first_attempt_for_a_row_with_no_collapsed_part', () => {
    revealMatchWhenLanded(target())
    vi.advanceTimersByTime(1000)
    expect(calls.log.filter((entry) => entry === 'ranges')).toHaveLength(1)
  })

  it('cancel_stops_the_poll', () => {
    const cancel = revealMatchWhenLanded(target({ revealToggleId: 'tool:abc' }))
    cancel()
    calls.ranges = [offscreenRange]
    vi.advanceTimersByTime(500)
    expect(viewport.scrollTop).toBe(0)
  })

  it('opens_every_nested_disclosure_after_the_row_disclosure', () => {
    revealMatchWhenLanded(target({ revealToggleId: 'chain:a', revealNestedToggleIds: ['card:a', 'fold:b', 'card:b'] }))
    expect(calls.setManualOpen.mock.calls.map((call) => call[1])).toEqual(['chain:a', 'card:a', 'fold:b', 'card:b'])
    expect(calls.setManualOpen.mock.calls.every((call) => call[2] === true)).toBe(true)
  })

  it('waits_for_a_jump_to_land_before_it_looks_for_the_match', () => {
    landed = false
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target({ immediate: false }))
    expect(viewport.scrollTop).toBe(0)
    vi.advanceTimersByTime(240)
    expect(viewport.scrollTop).toBe(0)
    landed = true
    vi.advanceTimersByTime(80)
    expect(viewport.scrollTop).toBe(660)
  })

  it('calls_on_give_up_once_when_the_match_never_appears_within_three_seconds', () => {
    const onGiveUp = vi.fn()
    revealMatchWhenLanded(target({ revealToggleId: 'tool:abc', onGiveUp }))
    vi.advanceTimersByTime(2900)
    expect(onGiveUp).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    expect(onGiveUp).toHaveBeenCalledTimes(1)
  })

  it('does_not_call_on_give_up_when_the_match_is_found', () => {
    const onGiveUp = vi.fn()
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target({ revealToggleId: 'tool:abc', onGiveUp }))
    vi.advanceTimersByTime(4000)
    expect(onGiveUp).not.toHaveBeenCalled()
  })

  it('clamps_at_once_to_the_last_rendered_match_for_a_row_with_nothing_to_open', () => {
    const onGiveUp = vi.fn()
    const onClamp = vi.fn()
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target({ ordinal: 3, onGiveUp, onClamp }))
    expect(viewport.scrollTop).toBe(660)
    expect(onClamp).toHaveBeenCalledTimes(1)
    expect(onGiveUp).not.toHaveBeenCalled()
  })

  it('keeps_polling_past_the_trigger_label_until_the_opened_body_shows_the_ordinal_match', () => {
    const onClamp = vi.fn()
    const nearRange = { getBoundingClientRect: () => ({ top: 100, bottom: 120 }) }
    const farRange = { getBoundingClientRect: () => ({ top: 900, bottom: 920 }) }
    calls.ranges = [nearRange]
    revealMatchWhenLanded(target({ ordinal: 2, revealToggleId: 'tool:abc', onClamp }))
    expect(viewport.scrollTop).toBe(0)
    calls.ranges = [nearRange, nearRange, farRange]
    vi.advanceTimersByTime(80)
    expect(viewport.scrollTop).toBe(860)
    expect(onClamp).not.toHaveBeenCalled()
  })

  it('clamps_at_the_deadline_when_an_opened_row_never_shows_the_ordinal_match', () => {
    const onGiveUp = vi.fn()
    const onClamp = vi.fn()
    calls.ranges = [offscreenRange]
    revealMatchWhenLanded(target({ ordinal: 3, revealToggleId: 'tool:abc', onGiveUp, onClamp }))
    vi.advanceTimersByTime(2900)
    expect(viewport.scrollTop).toBe(0)
    expect(onClamp).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    expect(viewport.scrollTop).toBe(660)
    expect(onClamp).toHaveBeenCalledTimes(1)
    expect(onGiveUp).not.toHaveBeenCalled()
  })

  it('gives_up_only_when_the_row_has_no_rendered_match_at_all', () => {
    const onGiveUp = vi.fn()
    revealMatchWhenLanded(target({ ordinal: 3, onGiveUp }))
    expect(onGiveUp).toHaveBeenCalledTimes(1)
  })
})
