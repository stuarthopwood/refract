import { describe, expect, it, vi } from 'vitest'
import type { ConversationInfo } from '../../../shared/model'
import { createConversationCount, visibleCount } from './useConversationCount'

type ReadResult = { ok: true; value: ConversationInfo[] } | { ok: false; message: string }

function entries(length: number): ConversationInfo[] {
  return Array.from({ length }, (_, index) => ({ file: `c${index}`, id: `c${index}` }) as ConversationInfo)
}

function setup() {
  const pending: Array<(result: ReadResult) => void> = []
  const read = vi.fn(() => {
    let resolve!: (result: ReadResult) => void
    const promise = new Promise<ReadResult>((done) => {
      resolve = done
    })
    pending.push(resolve)
    return promise
  })
  let listener: ((sessionId: string) => void) | null = null
  const unsubscribe = vi.fn(() => void (listener = null))
  const subscribe = vi.fn((next: (sessionId: string) => void) => {
    listener = next
    return unsubscribe
  })
  const onCount = vi.fn()
  const controller = createConversationCount({ sessionId: 's1', read, subscribe, onCount })
  return {
    controller,
    read,
    subscribe,
    unsubscribe,
    onCount,
    emit: (sessionId: string) => listener?.(sessionId),
    resolve: (index: number, result: ReadResult) => pending[index]!(result)
  }
}

// Microtasks only: the fake read resolves through promises, so no wall-clock wait is needed.
async function flush(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

describe('createConversationCount', () => {
  it('Given a row nobody touched, When it exists, Then nothing is read or subscribed', () => {
    const t = setup()
    expect(t.read).not.toHaveBeenCalled()
    expect(t.subscribe).not.toHaveBeenCalled()
  })

  it('Given two arms, When the second runs, Then there is still one read and one subscription', () => {
    const t = setup()
    t.controller.arm()
    t.controller.arm()
    expect(t.read).toHaveBeenCalledTimes(1)
    expect(t.subscribe).toHaveBeenCalledTimes(1)
  })

  it('Given an armed count, When another Session changes, Then no read happens; When this one does, Then it re-reads', async () => {
    const t = setup()
    t.controller.arm()
    t.resolve(0, { ok: true, value: entries(2) })
    await flush()
    t.emit('other')
    expect(t.read).toHaveBeenCalledTimes(1)
    t.emit('s1')
    expect(t.read).toHaveBeenCalledTimes(2)
    t.resolve(1, { ok: true, value: entries(3) })
    await flush()
    expect(t.onCount.mock.calls).toEqual([[2], [3]])
  })

  it('Given a failed read, When it lands, Then the last count stands', async () => {
    const t = setup()
    t.controller.arm()
    t.resolve(0, { ok: true, value: entries(2) })
    await flush()
    t.emit('s1')
    t.resolve(1, { ok: false, message: 'disk' })
    await flush()
    expect(t.onCount.mock.calls).toEqual([[2]])
  })

  it('Given an older response landing after a newer one, When it arrives, Then it is ignored', async () => {
    const t = setup()
    t.controller.arm()
    t.emit('s1')
    t.resolve(1, { ok: true, value: entries(5) })
    await flush()
    t.resolve(0, { ok: true, value: entries(1) })
    await flush()
    expect(t.onCount.mock.calls).toEqual([[5]])
  })

  it('Given dispose, When a late response lands or an event fires, Then it unsubscribed and nothing is applied', async () => {
    const t = setup()
    t.controller.arm()
    t.controller.dispose()
    expect(t.unsubscribe).toHaveBeenCalledTimes(1)
    t.resolve(0, { ok: true, value: entries(4) })
    await flush()
    expect(t.onCount).not.toHaveBeenCalled()
    t.controller.arm()
    expect(t.read).toHaveBeenCalledTimes(1)
  })

  it('Given the open list supplies the count, When held, Then events and responses cost no read', async () => {
    const t = setup()
    t.controller.arm()
    t.controller.hold(true)
    t.resolve(0, { ok: true, value: entries(4) })
    await flush()
    expect(t.onCount).not.toHaveBeenCalled()
    t.emit('s1')
    expect(t.read).toHaveBeenCalledTimes(1)
    t.controller.hold(false)
    t.emit('s1')
    expect(t.read).toHaveBeenCalledTimes(2)
  })

  it('Given the popover opens on an unarmed row, When open runs, Then no read is issued but changes are still watched', () => {
    const t = setup()
    t.controller.open()
    expect(t.read).not.toHaveBeenCalled()
    expect(t.subscribe).toHaveBeenCalledTimes(1)
    t.emit('s1')
    expect(t.read).not.toHaveBeenCalled()
    t.controller.hold(false)
    t.emit('s1')
    expect(t.read).toHaveBeenCalledTimes(1)
  })
})

describe('visibleCount', () => {
  it('Given a count read for another Session, When this Session shows its label, Then the stale count is hidden', () => {
    expect(visibleCount({ sessionId: 's1', count: 4 }, 's1')).toBe(4)
    expect(visibleCount({ sessionId: 's1', count: 4 }, 's2')).toBeNull()
  })
})
