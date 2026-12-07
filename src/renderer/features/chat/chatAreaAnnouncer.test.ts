import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'

const text = () => useChatAreaAnnouncer.getState().text
const announce = (message: string) => useChatAreaAnnouncer.getState().announce(message)

beforeEach(() => {
  vi.useFakeTimers()
  useChatAreaAnnouncer.setState({ text: '' })
})

afterEach(() => {
  vi.runAllTimers()
  vi.useRealTimers()
})

describe('useChatAreaAnnouncer (#71)', () => {
  it('clears first and fills on the next tick so a repeat is re-read', () => {
    announce('Pane closed')
    vi.advanceTimersByTime(0)
    expect(text()).toBe('Pane closed')
    announce('Pane closed')
    expect(text()).toBe('')
    vi.advanceTimersByTime(0)
    expect(text()).toBe('Pane closed')
  })

  it('joins announcements made in the same tick instead of replacing the earlier one', () => {
    // Mutation: drop the queue, which keeps only the last message.
    announce('Session a finished')
    announce('Session b stopped')
    vi.advanceTimersByTime(0)
    expect(text()).toBe('Session a finished. Session b stopped')
  })

  it('does not repeat an identical message made twice in one tick', () => {
    announce('Session a stopped')
    announce('Session a stopped')
    vi.advanceTimersByTime(0)
    expect(text()).toBe('Session a stopped')
  })

  it('does not carry a flushed batch into the next announcement', () => {
    announce('one')
    vi.advanceTimersByTime(0)
    announce('two')
    vi.advanceTimersByTime(0)
    expect(text()).toBe('two')
  })

  it('clears the text after six seconds', () => {
    announce('Pane closed')
    vi.advanceTimersByTime(0)
    vi.advanceTimersByTime(5999)
    expect(text()).toBe('Pane closed')
    vi.advanceTimersByTime(1)
    expect(text()).toBe('')
  })
})
