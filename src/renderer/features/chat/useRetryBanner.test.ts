import type { FocusEvent } from 'react'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const focus = vi.hoisted(() => ({ focusSessionPane: vi.fn(), isFocusStranded: vi.fn() }))

// The hook's store, focus and restore imports touch `window` at load; the builders under test need none of them.
vi.mock('@/state', () => ({ EMPTY_READOUT_ENTRY: {}, useReadoutStore: () => undefined }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: focus.focusSessionPane, isFocusStranded: focus.isFocusStranded }))
vi.mock('./chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: () => undefined }))
vi.mock('./restoreQueue', () => ({ stopAndRestore: () => Promise.resolve() }))

import { guardReentry, releaseRetryFocus, retryBannerEntry } from './useRetryBanner'

// The suite runs without a DOM, so a stand-in `Node` class lets the handler's `instanceof Node` check run.
class FakeNode {
  constructor(readonly isConnected: boolean) {}
}
vi.stubGlobal('Node', FakeNode)
afterAll(() => vi.unstubAllGlobals())
const blurFrom = (isConnected: boolean) => ({ target: new FakeNode(isConnected) }) as unknown as FocusEvent<HTMLElement>

describe('retryBannerEntry', () => {
  it('builds the warning region entry with a ghost Stop', () => {
    const entry = retryBannerEntry({ attempt: 2, maxAttempts: 5 }, { current: false }, () => {})
    expect(entry).toMatchObject({
      id: 'retry',
      severity: 'warning',
      title: 'Retrying',
      detail: 'Attempt 2 of 5',
      role: 'region',
      label: 'Retrying',
      slot: 'retry-banner',
      testId: 'retry-line'
    })
    expect(entry?.actions).toMatchObject([{ label: 'Stop', ariaLabel: 'Stop retrying', variant: 'ghost' }])
  })

  it.each([null, undefined])('has no entry when retry is %s', (retry) => {
    expect(retryBannerEntry(retry, { current: false }, () => {})).toBeNull()
  })

  it('runs the stop callback from Stop', () => {
    const onStop = vi.fn()
    retryBannerEntry({ attempt: 1, maxAttempts: 3 }, { current: false }, onStop)?.actions?.[0]?.onClick()
    expect(onStop).toHaveBeenCalledOnce()
  })

  it('sets the focus flag on focus and keeps it when a removed button blurs from a disconnected target', () => {
    const focusInside = { current: false }
    const entry = retryBannerEntry({ attempt: 1, maxAttempts: 3 }, focusInside, () => {})
    entry?.onFocus?.({} as FocusEvent<HTMLElement>)
    expect(focusInside.current).toBe(true)
    entry?.onBlur?.(blurFrom(false))
    expect(focusInside.current).toBe(true)
  })

  it('clears the focus flag when focus moves off a still-connected target', () => {
    const focusInside = { current: true }
    retryBannerEntry({ attempt: 1, maxAttempts: 3 }, focusInside, () => {})?.onBlur?.(blurFrom(true))
    expect(focusInside.current).toBe(false)
  })

  it('clears the focus flag when the slot demotes the banner behind +N more', () => {
    const focusInside = { current: true }
    retryBannerEntry({ attempt: 1, maxAttempts: 3 }, focusInside, () => {})?.onDemote?.()
    expect(focusInside.current).toBe(false)
  })
})

describe('guardReentry', () => {
  it('ignores a second call while the first is still running, then allows another', async () => {
    let release = () => {}
    const run = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const guarded = guardReentry(run)
    const first = guarded()
    await guarded()
    expect(run).toHaveBeenCalledOnce()
    release()
    await first
    const second = guarded()
    release()
    await second
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('allows another call after the action throws', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(undefined)
    const guarded = guardReentry(run)
    await expect(guarded()).rejects.toThrow('boom')
    await guarded()
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('releaseRetryFocus', () => {
  beforeEach(() => {
    focus.focusSessionPane.mockClear()
    focus.isFocusStranded.mockReset()
    vi.stubGlobal('document', { activeElement: null })
  })

  it('moves focus to the Session pane when the banner held it and it is now stranded', () => {
    focus.isFocusStranded.mockReturnValue(true)
    const focusInside = { current: true }
    releaseRetryFocus(focusInside, 's1')
    expect(focus.focusSessionPane).toHaveBeenCalledWith('s1')
    expect(focusInside.current).toBe(false)
  })

  it('leaves focus where the user put it when it is not stranded', () => {
    focus.isFocusStranded.mockReturnValue(false)
    const focusInside = { current: true }
    releaseRetryFocus(focusInside, 's1')
    expect(focus.focusSessionPane).not.toHaveBeenCalled()
    expect(focusInside.current).toBe(false)
  })

  it('does nothing when focus was never on the banner', () => {
    focus.isFocusStranded.mockReturnValue(true)
    releaseRetryFocus({ current: false }, 's1')
    expect(focus.focusSessionPane).not.toHaveBeenCalled()
  })
})
