import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as DrawModule from './drawCharacter'
import type { CharacterCtx, DrawInput, FrameImage } from './drawCharacter'
import { drawCharacter } from './drawCharacter'
import { CALM_FRAME_INTERVAL_MS, MIN_FRAME_INTERVAL_MS } from './useCharacterLoopGate'
import { createCharacterRenderer, frameIntervalMs, watchDevicePixelRatio } from './characterRenderer'
import type { CharacterView, RenderTarget } from './characterRenderer'
import { ALL_AVATAR_EMOTIONS, AVATAR_FRAME_KEYS } from './types'
import { BOT_1_LANDMARKS } from './manifest.fixture.spec'

vi.mock('./drawCharacter', async (importOriginal) => ({
  ...(await importOriginal<typeof DrawModule>()),
  drawCharacter: vi.fn((_surfaces: unknown, _input: unknown, state: unknown) => state)
}))

const draw = vi.mocked(drawCharacter)
const lastInput = (): DrawInput => draw.mock.calls.at(-1)?.[1] as DrawInput

class FakeRaf {
  private next = 1
  readonly queue = new Map<number, (nowMs: number) => void>()
  request = (cb: (nowMs: number) => void): number => {
    this.queue.set(this.next, cb)
    return this.next++
  }
  cancel = (id: number): void => {
    this.queue.delete(id)
  }
  get pending(): number {
    return this.queue.size
  }
  flush(nowMs: number): void {
    const callbacks = [...this.queue.values()]
    this.queue.clear()
    for (const cb of callbacks) cb(nowMs)
  }
}

class FakeQuery {
  readonly listeners = new Set<() => void>()
  constructor(readonly media: string) {}
  addEventListener(_type: string, listener: () => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }
}

const ctx = {} as CharacterCtx
const images = Object.fromEntries(AVATAR_FRAME_KEYS.map((key) => [key, { complete: true, naturalWidth: 512 } as FrameImage])) as Record<(typeof AVATAR_FRAME_KEYS)[number], FrameImage>

function view(over: Partial<CharacterView> = {}): CharacterView {
  return { images, cssSize: 128, emotion: 'working', frameKey: 'working', idleFrameKey: 'idle', landmarks: BOT_1_LANDMARKS, accentHex: '#59cfc0', mode: 'animated', animate: true, ...over }
}

describe('frameIntervalMs', () => {
  it('Given every emotion, When its cadence is read, Then only idle and sleepy are calm and the rest keep 30 fps', () => {
    expect(CALM_FRAME_INTERVAL_MS).toBe(100)
    expect(MIN_FRAME_INTERVAL_MS).toBe(33)
    for (const emotion of ALL_AVATAR_EMOTIONS) {
      const calm = emotion === 'idle' || emotion === 'sleepy'
      expect([emotion, frameIntervalMs(emotion)]).toEqual([emotion, calm ? CALM_FRAME_INTERVAL_MS : MIN_FRAME_INTERVAL_MS])
    }
  })
})

describe('createCharacterRenderer', () => {
  let raf: FakeRaf
  let dpr: number
  let resizes: number[]
  let queries: FakeQuery[]

  let target: RenderTarget
  const make = () => {
    target = { ctx: { ...ctx }, buffer: { ...ctx }, bufferImage: {} as CanvasImageSource, resize: (px) => resizes.push(px) }
    return createCharacterRenderer({ target, devicePixelRatio: () => dpr })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    raf = new FakeRaf()
    dpr = 1
    resizes = []
    queries = []
    draw.mockClear()
    vi.stubGlobal('requestAnimationFrame', raf.request)
    vi.stubGlobal('cancelAnimationFrame', raf.cancel)
    vi.stubGlobal('matchMedia', (media: string) => {
      const query = new FakeQuery(media)
      queries.push(query)
      return query
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([64, 128, 256].flatMap((size) => [1, 2].map((ratio) => [size, ratio] as const)))(
    'Given a %s px character at DPR %s, When shown, Then the backing store is size x DPR, a whole divisor of 512',
    (size, ratio) => {
      dpr = ratio
      make().update(view({ cssSize: size }))
      expect(resizes).toEqual([size * ratio])
      expect(512 % (size * ratio)).toBe(0)
    }
  )

  it('Given DPR 3, When shown at 128 px, Then the backing store stays at the 2x cap', () => {
    dpr = 3
    make().update(view({ cssSize: 128 }))
    expect(resizes).toEqual([256])
  })

  it('Given a new renderer and a resize, When shown, Then smoothing is off on the buffer and the visible context', () => {
    const renderer = make()
    expect(target.buffer.imageSmoothingEnabled).toBe(false)
    renderer.update(view())
    expect(target.ctx.imageSmoothingEnabled).toBe(false)
  })

  it('Given a shown character, When its size changes, Then the backing store resizes and smoothing is off again', () => {
    const renderer = make()
    renderer.update(view({ cssSize: 64, mode: 'static', animate: false }))
    target.ctx.imageSmoothingEnabled = true
    renderer.update(view({ cssSize: 256, mode: 'static', animate: false }))
    expect(resizes).toEqual([64, 256])
    expect(target.ctx.imageSmoothingEnabled).toBe(false)
    expect(lastInput().cssSize).toBe(256)
  })

  it('Given the 384 px size, When shown, Then the visible context smooths and every other size does not', () => {
    const renderer = make()
    renderer.update(view({ cssSize: 384, mode: 'static', animate: false }))
    expect(resizes).toEqual([512])
    expect(target.ctx.imageSmoothingEnabled).toBe(true)
    renderer.update(view({ cssSize: 256, mode: 'static', animate: false }))
    expect(target.ctx.imageSmoothingEnabled).toBe(false)
  })

  it('Given DPR 2 where 256 and 384 px share a backing store, When the size changes, Then smoothing still follows it', () => {
    dpr = 2
    const renderer = make()
    renderer.update(view({ cssSize: 256, mode: 'static', animate: false }))
    renderer.update(view({ cssSize: 384, mode: 'static', animate: false }))
    expect(resizes).toEqual([512])
    expect(target.ctx.imageSmoothingEnabled).toBe(true)
  })

  it('Given a manifest motion, When shown, Then the draw input carries it', () => {
    const renderer = make()
    renderer.update(view({ motion: { idle: 'sway', blink: false }, mode: 'static', animate: false }))
    expect(lastInput().motion).toEqual({ idle: 'sway', blink: false })
  })

  it('Given an animated view, When frames tick, Then it draws moving frames on the loop, sleeping between them', () => {
    const renderer = make()
    renderer.update(view())
    expect(raf.pending).toBe(1)
    // The loop sleeps by `performance.now() - frameTime`, so the fake clock follows the frame times.
    vi.advanceTimersByTime(1000)
    raf.flush(1000)
    // The loop sleeps on a timer between frames, so no request is pending until it wakes.
    expect(raf.pending).toBe(0)
    vi.advanceTimersByTime(40)
    expect(raf.pending).toBe(1)
    raf.flush(1040)
    expect(draw).toHaveBeenCalledTimes(2)
    expect(lastInput()).toMatchObject({ emotion: 'working', reduced: false, cssSize: 128 })
    expect(lastInput().elapsed).toBeCloseTo(0.04)
  })

  it('Given a running loop, When the gate stops it, Then no request stays pending', () => {
    const renderer = make()
    renderer.update(view())
    renderer.update(view({ animate: false }))
    expect(raf.pending).toBe(0)
  })

  it('Given a reduced-motion view, When updated, Then one static frame draws and no request is pending (SC-003)', () => {
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false, emotion: 'thinking' }))
    expect(draw).toHaveBeenCalledTimes(1)
    expect(lastInput()).toMatchObject({ emotion: 'thinking', reduced: true, elapsed: 0 })
    expect(raf.pending).toBe(0)
  })

  it('Given forced colours, When a working emotion arrives, Then the idle frame draws, once, with no request pending (SC-003)', () => {
    const renderer = make()
    renderer.update(view({ mode: 'forced-colors', animate: false, emotion: 'working' }))
    expect(draw).toHaveBeenCalledTimes(1)
    expect(lastInput()).toMatchObject({ emotion: 'idle', frameKey: 'idle' })
    expect(raf.pending).toBe(0)
  })

  it('Given a static view, When the emotion changes, Then a new static frame draws', () => {
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false, emotion: 'idle' }))
    renderer.update(view({ mode: 'static', animate: false, emotion: 'excited' }))
    expect(draw).toHaveBeenCalledTimes(2)
    expect(lastInput()).toMatchObject({ emotion: 'excited', frameKey: 'working' })
  })

  it('Given a static view, When the character is swapped, Then the next frame draws from the new images', () => {
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false }))
    const swapped = { ...images }
    renderer.update(view({ mode: 'static', animate: false, images: swapped, landmarks: { ...BOT_1_LANDMARKS, mouthUV: [0.4, 0.4] } }))
    expect(draw).toHaveBeenCalledTimes(2)
    expect(lastInput().images).toBe(swapped)
    expect(lastInput().landmarks.mouthUV).toEqual([0.4, 0.4])
  })

  it('Given a static view, When a frame image finishes loading, Then redraw repaints it', () => {
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false }))
    renderer.redraw()
    expect(draw).toHaveBeenCalledTimes(2)
  })

  it('Given an animated view, When redraw is called, Then it does not draw out of the loop', () => {
    const renderer = make()
    renderer.update(view())
    renderer.redraw()
    expect(draw).not.toHaveBeenCalled()
  })

  it('Given a pose already painted, When the character is swapped to frames in the same pose, Then the pose repaints', () => {
    let paints = 0
    draw.mockImplementation((_surfaces, _input, state) => {
      if (state.shown !== 'pose') paints++
      return { ...state, shown: 'pose' }
    })
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false }))
    renderer.update(view({ mode: 'static', animate: false, images: { ...images } }))
    expect(paints).toBe(2)
    renderer.update(view({ mode: 'static', animate: false, images: { ...images } }))
    expect(paints).toBe(3)
  })

  it('Given a static view, When the display ratio changes, Then the canvas resizes and repaints', () => {
    const renderer = make()
    renderer.update(view({ mode: 'static', animate: false }))
    draw.mockClear()
    dpr = 2
    for (const listener of [...queries[0]!.listeners]) listener()
    expect(resizes).toEqual([128, 256])
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it('Given a disposed renderer, When it is disposed, Then nothing stays pending or subscribed', () => {
    const renderer = make()
    renderer.update(view())
    renderer.dispose()
    expect(raf.pending).toBe(0)
    expect(queries.every((q) => q.listeners.size === 0)).toBe(true)
  })

  it('Given an idle loop whose pose has not moved, When the display ratio changes, Then the next frame repaints instead of skipping it', () => {
    // The mocked draw models drawCharacter's skip: a state that already shows the pose paints nothing.
    let paints = 0
    draw.mockImplementation((_surfaces, _input, state) => {
      if (state.shown !== 'pose') paints++
      return { ...state, shown: 'pose' }
    })
    const renderer = make()
    renderer.update(view({ emotion: 'idle', frameKey: 'idle' }))
    raf.flush(performance.now())
    expect(paints).toBe(1)
    dpr = 2
    for (const listener of [...queries[0]!.listeners]) listener()
    vi.advanceTimersByTime(CALM_FRAME_INTERVAL_MS)
    expect(draw).toHaveBeenCalledTimes(2)
    expect(paints).toBe(2)
  })

  it('Given an idle loop, When the emotion becomes working, Then draws go from 100 ms apart to 33 ms apart', () => {
    const times: number[] = []
    draw.mockImplementation((_surfaces, _input, state) => {
      times.push(performance.now())
      return state
    })
    // The deltas between consecutive draws: index n is the gap before draw n + 1.
    const gaps = (): number[] => times.slice(1).map((t, i) => t - times[i]!)
    // Steps 1 ms at a time, delivering animation frames the way a display would.
    const run = (ms: number): void => {
      for (let i = 0; i < ms; i++) {
        vi.advanceTimersByTime(1)
        raf.flush(performance.now())
      }
    }
    const renderer = make()
    renderer.update(view({ emotion: 'idle', frameKey: 'idle' }))
    raf.flush(performance.now())
    run(310)
    expect(gaps()).toEqual([100, 100, 100])
    const idleDraws = times.length
    renderer.update(view({ emotion: 'working' }))
    run(300)
    expect(times.length).toBeGreaterThan(idleDraws + 5)
    // gaps()[idleDraws - 1] is the first working draw, which waits out the idle sleep already running; every one after it is on the 30 fps cadence.
    const working = gaps().slice(idleDraws)
    for (const gap of working) {
      expect(gap).toBeGreaterThanOrEqual(MIN_FRAME_INTERVAL_MS)
      expect(gap).toBeLessThan(MIN_FRAME_INTERVAL_MS + 8)
    }
  })

  it('Given an idle loop asleep between draws, When disposed, Then no timer is left', () => {
    const renderer = make()
    renderer.update(view({ emotion: 'idle', frameKey: 'idle' }))
    raf.flush(performance.now())
    expect(vi.getTimerCount()).toBe(1)
    renderer.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('watchDevicePixelRatio', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('Given a ratio change, When the query fires, Then it re-arms for the new ratio and reports once', () => {
    const queries: FakeQuery[] = []
    vi.stubGlobal('matchMedia', (media: string) => {
      const query = new FakeQuery(media)
      queries.push(query)
      return query
    })
    let dpr = 1
    const onChange = vi.fn()
    const stop = watchDevicePixelRatio(() => dpr, onChange)
    expect(queries[0]?.media).toBe('(resolution: 1dppx)')
    dpr = 2
    for (const listener of [...queries[0]!.listeners]) listener()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(queries[0]!.listeners.size).toBe(0)
    expect(queries[1]?.media).toBe('(resolution: 2dppx)')
    stop()
    expect(queries[1]!.listeners.size).toBe(0)
  })
})
