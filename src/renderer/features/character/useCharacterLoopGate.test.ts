import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFrameLoop, createLoopGate, deriveLoopGate, FORCED_COLORS_QUERY, frameBudget } from './useCharacterLoopGate'
import type { LoopGate, LoopGateState } from './useCharacterLoopGate'
import { OS_REDUCED_MOTION_QUERY } from '../../lib/reducedMotion'

type Listener = (event?: { matches: boolean }) => void

class FakeEventTarget {
  readonly listeners = new Map<string, Set<Listener>>()
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener))
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }
  fire(type: string, event?: { matches: boolean }): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }
  get listenerCount(): number {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0)
  }
}

class FakeDocument extends FakeEventTarget {
  visibilityState = 'visible'
  focused = true
  documentElement = { dataset: {} as Record<string, string> }
  hasFocus(): boolean {
    return this.focused
  }
}

class FakeMedia extends FakeEventTarget {
  matches = false
  set(matches: boolean): void {
    this.matches = matches
    this.fire('change', { matches })
  }
}

class FakeMutationObserver {
  static instances: FakeMutationObserver[] = []
  disconnected = false
  constructor(readonly callback: () => void) {
    FakeMutationObserver.instances.push(this)
  }
  observe(): void {}
  disconnect(): void {
    this.disconnected = true
  }
}

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  disconnected = false
  constructor(readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    FakeIntersectionObserver.instances.push(this)
  }
  observe(): void {}
  disconnect(): void {
    this.disconnected = true
  }
  report(isIntersecting: boolean): void {
    this.callback([{ isIntersecting }])
  }
}

let doc: FakeDocument
let win: FakeEventTarget
let media: Map<string, FakeMedia>

function mediaFor(query: string): FakeMedia {
  const existing = media.get(query)
  if (existing) return existing
  const created = new FakeMedia()
  media.set(query, created)
  return created
}

beforeEach(() => {
  doc = new FakeDocument()
  win = new FakeEventTarget()
  media = new Map()
  FakeMutationObserver.instances = []
  FakeIntersectionObserver.instances = []
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  vi.stubGlobal('matchMedia', mediaFor)
  vi.stubGlobal('MutationObserver', FakeMutationObserver)
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
})
afterEach(() => vi.unstubAllGlobals())

const target = {} as Element
const RUNNING: LoopGateState = { animate: true, mode: 'animated' }

function openGate(): { gate: LoopGate; states: LoopGateState[] } {
  const states: LoopGateState[] = []
  const gate = createLoopGate((state) => states.push(state))
  gate.setTarget(target)
  return { gate, states }
}

describe('deriveLoopGate', () => {
  const calm = { documentVisible: true, windowFocused: true, onScreen: true, paneFocused: true, osReduced: false, appReduced: false, forcedColors: false, windowMinimised: false }

  it('Given nothing hides or reduces the character, When derived, Then it animates', () => {
    expect(deriveLoopGate(calm)).toEqual(RUNNING)
  })

  it('Given forced colours and reduced motion together, When derived, Then forced colours wins', () => {
    expect(deriveLoopGate({ ...calm, forcedColors: true, osReduced: true })).toEqual({ animate: false, mode: 'forced-colors' })
  })

  it('Given a reduced-motion user with an unfocused pane, When derived, Then the mode stays static, not animated', () => {
    expect(deriveLoopGate({ ...calm, appReduced: true, paneFocused: false })).toEqual({ animate: false, mode: 'static' })
  })

  it('Given a minimised window that still reads visible and focused, When derived, Then the loop stops', () => {
    expect(deriveLoopGate({ ...calm, windowMinimised: true })).toEqual({ animate: false, mode: 'animated' })
  })
})

describe('createLoopGate (SC-003, SC-004)', () => {
  // The tests below install fake timers inline; a failed assertion must not leak them into later tests.
  afterEach(() => vi.useRealTimers())

  it('Given a visible focused window, When the gate opens, Then it animates', () => {
    expect(openGate().gate.state()).toEqual(RUNNING)
  })

  it('Given a window minimised then restored, When the poll runs, Then the loop stops and resumes', () => {
    vi.useFakeTimers()
    const position = win as unknown as { screenX: number; screenY: number }
    position.screenX = 40
    position.screenY = 40
    const { gate, states } = openGate()
    position.screenX = -32000
    position.screenY = -32000
    vi.advanceTimersByTime(1000)
    expect(gate.state()).toEqual({ animate: false, mode: 'animated' })
    position.screenX = 40
    position.screenY = 40
    vi.advanceTimersByTime(1000)
    expect(states.map((state) => state.animate)).toEqual([false, true])
    gate.dispose()
  })

  it('Given an open gate, When it is disposed, Then the minimise poll timer is cleared', () => {
    vi.useFakeTimers()
    const { gate } = openGate()
    expect(vi.getTimerCount()).toBe(1)
    gate.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  const causes: Array<[string, (gate: LoopGate) => void, (gate: LoopGate) => void]> = [
    [
      'a hidden document',
      () => {
        doc.visibilityState = 'hidden'
        doc.fire('visibilitychange')
      },
      () => {
        doc.visibilityState = 'visible'
        doc.fire('visibilitychange')
      }
    ],
    [
      'a blurred window',
      () => {
        doc.focused = false
        win.fire('blur')
      },
      () => {
        doc.focused = true
        win.fire('focus')
      }
    ],
    ['an off-screen character', () => FakeIntersectionObserver.instances[0]!.report(false), () => FakeIntersectionObserver.instances[0]!.report(true)],
    ['an unfocused pane', (gate) => gate.setPaneFocused(false), (gate) => gate.setPaneFocused(true)]
  ]
  it.each(causes)('Given %s, When it starts and later ends, Then the loop stops and resumes with no remount', (_name, start, end) => {
    const { gate, states } = openGate()
    start(gate)
    expect(gate.state()).toEqual({ animate: false, mode: 'animated' })
    end(gate)
    expect(gate.state()).toEqual(RUNNING)
    expect(states).toEqual([{ animate: false, mode: 'animated' }, RUNNING])
  })

  it('Given the OS prefers reduced motion, When the preference flips, Then the mode follows without a remount', () => {
    const { gate } = openGate()
    mediaFor(OS_REDUCED_MOTION_QUERY).set(true)
    expect(gate.state()).toEqual({ animate: false, mode: 'static' })
    mediaFor(OS_REDUCED_MOTION_QUERY).set(false)
    expect(gate.state()).toEqual(RUNNING)
  })

  it('Given the app switch, When data-reduce-motion flips, Then the mode follows', () => {
    const { gate } = openGate()
    const observer = FakeMutationObserver.instances[0]!
    doc.documentElement.dataset.reduceMotion = 'on'
    observer.callback()
    expect(gate.state()).toEqual({ animate: false, mode: 'static' })
    delete doc.documentElement.dataset.reduceMotion
    observer.callback()
    expect(gate.state()).toEqual(RUNNING)
  })

  it('Given a Session that opens already reduced, When the gate opens, Then it never animates', () => {
    mediaFor(OS_REDUCED_MOTION_QUERY).matches = true
    expect(openGate().gate.state()).toEqual({ animate: false, mode: 'static' })
  })

  it('Given forced colours, When the query flips, Then the mode is forced-colors and animation stops', () => {
    const { gate } = openGate()
    mediaFor(FORCED_COLORS_QUERY).set(true)
    expect(gate.state()).toEqual({ animate: false, mode: 'forced-colors' })
    mediaFor(FORCED_COLORS_QUERY).set(false)
    expect(gate.state()).toEqual(RUNNING)
  })

  it('Given an unchanged state, When focus events repeat, Then nothing is published', () => {
    const { states } = openGate()
    win.fire('focus')
    doc.fire('visibilitychange')
    expect(states).toEqual([])
  })

  it('Given the gate was off-screen, When the target is dropped, Then it counts as on screen and the observer is disconnected', () => {
    const { gate } = openGate()
    FakeIntersectionObserver.instances[0]!.report(false)
    gate.setTarget(null)
    expect(gate.state()).toEqual(RUNNING)
    expect(FakeIntersectionObserver.instances[0]!.disconnected).toBe(true)
  })

  it('Given a disposed gate, When signals change, Then nothing is published and every listener is gone', () => {
    const { gate, states } = openGate()
    gate.dispose()
    doc.visibilityState = 'hidden'
    doc.fire('visibilitychange')
    win.fire('blur')
    mediaFor(OS_REDUCED_MOTION_QUERY).set(true)
    mediaFor(FORCED_COLORS_QUERY).set(true)
    expect(states).toEqual([])
    expect(doc.listenerCount + win.listenerCount).toBe(0)
    expect([...media.values()].every((query) => query.listenerCount === 0)).toBe(true)
    expect(FakeMutationObserver.instances.every((observer) => observer.disconnected)).toBe(true)
    expect(FakeIntersectionObserver.instances.every((observer) => observer.disconnected)).toBe(true)
  })
})

describe('frameBudget', () => {
  it.each([
    [null, 0, true],
    [0, 16.7, false],
    [0, 32.9, false],
    [0, 33, true],
    [100, 133.3, true]
  ])('Given the last draw at %s and now at %s, When checked, Then drawing is %s', (last, now, expected) => {
    expect(frameBudget(last, now)).toBe(expected)
  })
})

describe('createFrameLoop with the gate', () => {
  let queue: Map<number, (now: number) => void>
  let nextId: number
  const raf = vi.fn((callback: (now: number) => void) => {
    queue.set(nextId, callback)
    return nextId++
  })
  const caf = vi.fn((id: number) => {
    queue.delete(id)
  })
  const flush = (now: number): void => {
    const callbacks = [...queue.values()]
    queue.clear()
    for (const callback of callbacks) callback(now)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    queue = new Map()
    nextId = 1
    raf.mockClear()
    caf.mockClear()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function gatedLoop(draw: (now: number, dt: number) => void = () => undefined) {
    const loop = createFrameLoop(draw)
    const gate = createLoopGate((state) => loop.setRunning(state.animate))
    gate.setTarget(target)
    loop.setRunning(gate.state().animate)
    return { gate, loop }
  }

  it('Given a running loop, When 60 Hz frames arrive, Then it draws every second frame and sleeps between them', () => {
    const draws: Array<[number, number]> = []
    gatedLoop((now, dt) => draws.push([now, dt]))
    flush(0)
    // No frame is requested until the timer fires, so the page is not woken at 60 Hz for nothing.
    expect(queue.size).toBe(0)
    vi.advanceTimersByTime(30)
    expect(queue.size).toBe(1)
    flush(33)
    vi.advanceTimersByTime(30)
    flush(66)
    expect(draws).toEqual([
      [0, 0],
      [33, 33],
      [66, 33]
    ])
  })

  it('Given a calm interval, When a frame arrives early, Then it waits for the next one and draws on time', () => {
    const draws: Array<[number, number]> = []
    const loop = createFrameLoop((now, dt) => draws.push([now, dt]), () => 45)
    loop.setRunning(true)
    flush(0)
    vi.advanceTimersByTime(30)
    expect(queue.size).toBe(0)
    vi.advanceTimersByTime(10)
    expect(queue.size).toBe(1)
    flush(33)
    expect(draws).toEqual([[0, 0]])
    flush(50)
    expect(draws).toEqual([
      [0, 0],
      [50, 50]
    ])
  })

  it('Given a calm 80 ms interval, When the loop runs, Then the timer draws each frame and no animation frame is requested between them', () => {
    const draws: number[] = []
    const loop = createFrameLoop((now) => draws.push(now), () => 80)
    loop.setRunning(true)
    flush(0)
    expect(raf).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(80 * 5 + 5)
    expect(draws).toHaveLength(6)
    expect(raf).toHaveBeenCalledTimes(1)
    expect(queue.size).toBe(0)
    loop.setRunning(false)
    vi.advanceTimersByTime(1000)
    expect(draws).toHaveLength(6)
  })

  it('Given a sleeping loop, When it stops, Then the timer is cancelled and no frame is requested later', () => {
    const draw = vi.fn()
    const loop = createFrameLoop(draw)
    loop.setRunning(true)
    flush(0)
    loop.setRunning(false)
    vi.advanceTimersByTime(1000)
    expect(queue.size).toBe(0)
    expect(raf).toHaveBeenCalledTimes(1)
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the document hides', () => ((doc.visibilityState = 'hidden'), doc.fire('visibilitychange'))],
    ['the window blurs', () => ((doc.focused = false), win.fire('blur'))],
    ['the character goes off screen', () => FakeIntersectionObserver.instances[0]!.report(false)],
    ['the pane loses focus', (gate: LoopGate) => gate.setPaneFocused(false)]
  ])('Given a running loop, When %s, Then no frame stays pending and it resumes on return', (_name, hide) => {
    const draw = vi.fn()
    const { gate } = gatedLoop(draw)
    flush(0)
    hide(gate)
    expect(queue.size).toBe(0)
    expect(caf).toHaveBeenCalledTimes(1)
    flush(1000)
    expect(draw).toHaveBeenCalledTimes(1)

    doc.visibilityState = 'visible'
    doc.focused = true
    win.fire('focus')
    doc.fire('visibilitychange')
    gate.setPaneFocused(true)
    FakeIntersectionObserver.instances[0]!.report(true)
    expect(queue.size).toBe(1)
    flush(2000)
    expect(draw).toHaveBeenCalledTimes(2)
  })

  it('Given reduced motion or forced colours at open, When the loop is wired, Then no frame is ever requested', () => {
    for (const query of [OS_REDUCED_MOTION_QUERY, FORCED_COLORS_QUERY]) {
      media.clear()
      mediaFor(query).matches = true
      gatedLoop()
      expect(raf).not.toHaveBeenCalled()
      expect(queue.size).toBe(0)
    }
  })

  it('Given a running loop, When reduced motion switches on, Then the pending frame is cancelled', () => {
    gatedLoop()
    expect(queue.size).toBe(1)
    mediaFor(OS_REDUCED_MOTION_QUERY).set(true)
    expect(queue.size).toBe(0)
  })

  it('Given a paused loop, When it resumes, Then the first frame draws at once and the pause is not a long frame', () => {
    const draws: Array<[number, number]> = []
    const { gate } = gatedLoop((now, dt) => draws.push([now, dt]))
    flush(0)
    gate.setPaneFocused(false)
    gate.setPaneFocused(true)
    flush(5000)
    expect(draws).toEqual([
      [0, 0],
      [5000, 0]
    ])
  })

  it('Given a disposed loop, When a frame fires late, Then it draws nothing and requests nothing', () => {
    const draw = vi.fn()
    const { loop } = gatedLoop(draw)
    loop.dispose()
    flush(100)
    expect(draw).not.toHaveBeenCalled()
    expect(queue.size).toBe(0)
  })
})
