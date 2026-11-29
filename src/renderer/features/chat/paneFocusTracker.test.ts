import { describe, expect, it } from 'vitest'
import { trackPaneFocus, type PaneFocusEnv } from './paneFocusTracker'

type Listener = () => void

/** A hand-driven document and frame queue: nothing runs until the test says so. */
function fakeEnv() {
  const listeners = new Map<string, Set<Listener>>()
  const frames = new Map<number, () => void>()
  let nextFrame = 1
  const inside = { id: 'inside' }
  const outside = { id: 'outside' }
  const pane = { contains: (element: unknown) => element === inside } as unknown as Element
  const doc = {
    activeElement: null as Element | null,
    addEventListener: (type: string, listener: Listener) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener),
    removeEventListener: (type: string, listener: Listener) => void listeners.get(type)?.delete(listener)
  }
  const env: PaneFocusEnv = {
    document: doc,
    requestFrame: (callback) => {
      frames.set(nextFrame, callback)
      return nextFrame++
    },
    cancelFrame: (id) => void frames.delete(id)
  }
  return {
    env,
    pane,
    inside: inside as unknown as Element,
    outside: outside as unknown as Element,
    focusTo(element: Element | null) {
      doc.activeElement = element
    },
    fire: (type: string) => listeners.get(type)?.forEach((listener) => listener()),
    runFrames() {
      const due = [...frames.values()]
      frames.clear()
      due.forEach((callback) => callback())
    },
    pendingFrames: () => frames.size,
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0)
  }
}

describe('trackPaneFocus (#71)', () => {
  it('reads true as soon as focus enters the pane', () => {
    const fake = fakeEnv()
    const tracker = trackPaneFocus(() => fake.pane, fake.env)
    expect(tracker.hadFocus()).toBe(false)
    fake.focusTo(fake.inside)
    fake.fire('focusin')
    expect(tracker.hadFocus()).toBe(true)
  })

  it('goes false a frame after focus falls to <body>, not before', () => {
    // Mutation: read the flag synchronously on focusout, while the old element is still active.
    const fake = fakeEnv()
    fake.focusTo(fake.inside)
    const tracker = trackPaneFocus(() => fake.pane, fake.env)
    fake.fire('focusout')
    expect(tracker.hadFocus()).toBe(true)
    fake.focusTo(null)
    fake.runFrames()
    expect(tracker.hadFocus()).toBe(false)
  })

  it('stays true when only the window blurred and the active element did not move', () => {
    const fake = fakeEnv()
    fake.focusTo(fake.inside)
    const tracker = trackPaneFocus(() => fake.pane, fake.env)
    fake.fire('focusout')
    fake.runFrames()
    expect(tracker.hadFocus()).toBe(true)
  })

  it('collapses repeated focusouts into one pending frame', () => {
    const fake = fakeEnv()
    trackPaneFocus(() => fake.pane, fake.env)
    fake.fire('focusout')
    fake.fire('focusout')
    expect(fake.pendingFrames()).toBe(1)
  })

  it('cancels the pending frame and removes its listeners on dispose', () => {
    // Mutation: leave the frame queued, so it fires after unmount.
    const fake = fakeEnv()
    const tracker = trackPaneFocus(() => fake.pane, fake.env)
    fake.fire('focusout')
    expect(fake.pendingFrames()).toBe(1)
    tracker.dispose()
    expect(fake.pendingFrames()).toBe(0)
    expect(fake.listenerCount()).toBe(0)
  })

  it('reads false when the pane element is gone', () => {
    const fake = fakeEnv()
    fake.focusTo(fake.inside)
    const tracker = trackPaneFocus(() => null, fake.env)
    expect(tracker.hadFocus()).toBe(false)
  })
})
