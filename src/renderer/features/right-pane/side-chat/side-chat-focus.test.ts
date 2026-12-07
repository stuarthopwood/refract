import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRightPaneStore } from '@/state/right-pane-store'
import { scheduleSideChatFocus } from './side-chat-focus'

const served = () => useRightPaneStore.getState().sideChatFocusServedId

beforeEach(() => {
  vi.useFakeTimers()
  useRightPaneStore.setState({ sideChatFocusRequestId: 0, sideChatFocusServedId: 0 })
})

afterEach(() => vi.useRealTimers())

describe('scheduleSideChatFocus', () => {
  it('focuses on the next tick, not synchronously, and only then marks the request served', () => {
    const focus = vi.fn()
    scheduleSideChatFocus(3, focus)
    expect(focus).not.toHaveBeenCalled()
    expect(served()).toBe(0)
    vi.runAllTimers()
    expect(focus).toHaveBeenCalledOnce()
    expect(served()).toBe(3)
  })

  it('marks the request served after the focus ran, never before', () => {
    const servedWhenFocused: number[] = []
    scheduleSideChatFocus(2, () => servedWhenFocused.push(served()))
    vi.runAllTimers()
    expect(servedWhenFocused).toEqual([0])
  })

  it('serves a request cancelled by an unmount again on the next mount', () => {
    const focus = vi.fn()
    const cleanup = scheduleSideChatFocus(5, focus)
    cleanup()
    vi.runAllTimers()
    expect(focus).not.toHaveBeenCalled()
    expect(served()).toBe(0)
    scheduleSideChatFocus(5, focus)
    vi.runAllTimers()
    expect(focus).toHaveBeenCalledOnce()
    expect(served()).toBe(5)
  })

  it('leaves focus alone when a remount (an Arrow key onto the tab) sees a request it already served', () => {
    const focus = vi.fn()
    scheduleSideChatFocus(4, focus)
    vi.runAllTimers()
    focus.mockClear()
    scheduleSideChatFocus(4, focus)
    vi.runAllTimers()
    expect(focus).not.toHaveBeenCalled()
  })

  it('serves a newer request after an older one was served', () => {
    const focus = vi.fn()
    scheduleSideChatFocus(1, focus)
    vi.runAllTimers()
    scheduleSideChatFocus(2, focus)
    vi.runAllTimers()
    expect(focus).toHaveBeenCalledTimes(2)
    expect(served()).toBe(2)
  })

  it('never focuses before any request was raised', () => {
    const focus = vi.fn()
    scheduleSideChatFocus(0, focus)
    vi.runAllTimers()
    expect(focus).not.toHaveBeenCalled()
    expect(served()).toBe(0)
  })
})
