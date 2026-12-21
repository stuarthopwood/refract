import { describe, expect, it, vi } from 'vitest'
import type { AvatarEmotion, AvatarFrameKey, AvatarMotion } from '../../../shared/ipc-avatar'
import { BUFFER_SIZE, damp, drawCharacter, initialAnimationState, stripCount } from './drawCharacter'
import type { CharacterCtx, DrawInput, FrameImage } from './drawCharacter'
import { EMOTION_TO_FRAME_KEY } from './presets'
import { BOT_1_LANDMARKS } from './manifest.fixture.spec'
import { AVATAR_FRAME_KEYS } from './types'

function recordingCtx() {
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => gradient),
    createLinearGradient: vi.fn(() => gradient),
    fillRect: vi.fn(),
    fill: vi.fn(),
    moveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    stroke: vi.fn(),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1
  }
  return ctx as typeof ctx & CharacterCtx
}

const loaded = (): FrameImage => ({ complete: true, naturalWidth: 512 }) as unknown as FrameImage
const pending = (): FrameImage => ({ complete: false, naturalWidth: 0 }) as unknown as FrameImage

function setup(overrides: Partial<DrawInput> = {}, images?: Partial<Record<AvatarFrameKey, FrameImage>>) {
  const ctx = recordingCtx()
  const buffer = recordingCtx()
  const frames = Object.fromEntries(AVATAR_FRAME_KEYS.map((key) => [key, images?.[key] ?? loaded()])) as Record<AvatarFrameKey, FrameImage>
  const input: DrawInput = {
    emotion: 'idle',
    elapsed: 1,
    cssSize: 96,
    frameKey: EMOTION_TO_FRAME_KEY[overrides.emotion ?? 'idle'],
    glowRgb: [127, 209, 255],
    landmarks: BOT_1_LANDMARKS,
    reduced: false,
    images: frames,
    ...overrides
  }
  const surfaces = { ctx, pxSize: 96, buffer, bufferImage: {} as CanvasImageSource }
  return { ctx, buffer, frames, input, surfaces }
}

const emotionState = (emotion: AvatarEmotion) => initialAnimationState(emotion, EMOTION_TO_FRAME_KEY[emotion])

describe('stripCount', () => {
  it.each([
    [32, 12],
    [64, 12],
    [65, 32],
    [256, 32]
  ])('Given a %i px character, When strips are chosen, Then it has %i', (size, strips) => {
    expect(stripCount(size)).toBe(strips)
  })

  it('Given a 96 px and a 64 px character, When drawn, Then the visible canvas gets 32 and 12 strip draws', () => {
    const big = setup({ cssSize: 96 })
    drawCharacter(big.surfaces, big.input, emotionState('idle'), 0)
    expect(big.ctx.drawImage).toHaveBeenCalledTimes(32)

    const small = setup({ cssSize: 64 })
    drawCharacter(small.surfaces, small.input, emotionState('idle'), 0)
    expect(small.ctx.drawImage).toHaveBeenCalledTimes(12)
  })
})

describe('damp', () => {
  it('Given dt of 0, When damped, Then the value does not move', () => {
    expect(damp(0.3, 1, 10, 0)).toBe(0.3)
  })

  it.each([
    [0, 1],
    [1, 0]
  ])('Given a start of %d and target of %d, When dt grows, Then it approaches the target and never passes it', (from, to) => {
    let previous = from
    for (const dt of [0.001, 0.01, 0.1, 1, 100, 1e6]) {
      const value = damp(from, to, 14, dt)
      expect(Math.abs(to - value)).toBeLessThanOrEqual(Math.abs(to - previous))
      expect(from < to ? value <= to : value >= to).toBe(true)
      previous = value
    }
    expect(damp(from, to, 14, 1e6)).toBeCloseTo(to, 10)
  })
})

describe('drawCharacter', () => {
  it('Given a closed eye, When drawn, Then the lid gradient is painted; open eyes paint none', () => {
    const open = setup({ elapsed: 1 })
    drawCharacter(open.surfaces, open.input, emotionState('idle'), 0)
    expect(open.buffer.createLinearGradient).not.toHaveBeenCalled()

    const blinking = setup({ elapsed: 3.3 })
    drawCharacter(blinking.surfaces, blinking.input, { ...emotionState('idle'), blinkL: 1, blinkR: 1 }, 0)
    expect(blinking.buffer.createLinearGradient).toHaveBeenCalledTimes(2)
    expect(blinking.buffer.fillRect).toHaveBeenCalled()
  })

  it('Given a static request, When drawn at different times, Then nothing moves and only the dim factor differs by emotion', () => {
    const calls = (emotion: AvatarEmotion, elapsed: number) => {
      const run = setup({ emotion, elapsed, reduced: true })
      const next = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0.016)
      return { next, strips: run.ctx.drawImage.mock.calls }
    }
    const early = calls('working', 0.2)
    const late = calls('working', 2.9)
    expect(late.strips).toEqual(early.strips)
    expect(early.next).toMatchObject({ bobY: 0, squashX: 1, squashY: 1, topBendX: 0, jitterX: 0, blinkL: 0, mouthBounce: 0, glowPulse: 0 })

    const idle = calls('idle', 0.2).next
    const sleepy = calls('sleepy', 0.2)
    expect(idle.dimFactor).toBe(1)
    expect(sleepy.next.dimFactor).toBeLessThan(idle.dimFactor)
    expect(sleepy.strips).toEqual(calls('idle', 0.2).strips)
  })

  it('Given a frame not yet loaded, When the emotion changes, Then the previous frame is drawn', () => {
    const run = setup({ emotion: 'working' }, { working: pending() })
    drawCharacter(run.surfaces, run.input, emotionState('idle'), 0.016)
    expect(run.buffer.drawImage.mock.calls[0]?.[0]).toBe(run.frames.idle)
  })

  it('Given no frame loaded, When drawn, Then the canvas is cleared and nothing is composed', () => {
    const none = Object.fromEntries(AVATAR_FRAME_KEYS.map((key) => [key, pending()])) as Record<AvatarFrameKey, FrameImage>
    const run = setup({}, none)
    drawCharacter(run.surfaces, run.input, emotionState('idle'), 0)
    expect(run.ctx.clearRect).toHaveBeenCalledWith(0, 0, 96, 96)
    expect(run.ctx.drawImage).not.toHaveBeenCalled()
    expect(run.buffer.drawImage).not.toHaveBeenCalled()
  })

  it('Given a frame key that differs from the emotion table, When drawn, Then the key decides the frame', () => {
    const run = setup({ emotion: 'idle', frameKey: 'concerned' })
    drawCharacter(run.surfaces, run.input, emotionState('idle'), 0.016)
    expect(run.buffer.drawImage.mock.calls[1]?.[0]).toBe(run.frames.concerned)
  })

  it('Given an accent colour, When the eyes glow, Then the glow gradient uses that colour', () => {
    const run = setup({ glowRgb: [1, 2, 3] })
    drawCharacter(run.surfaces, run.input, { ...emotionState('idle'), glowPulse: 1 }, 0)
    const stops = run.buffer.createRadialGradient.mock.results.flatMap((result) => result.value.addColorStop.mock.calls.map((call: unknown[]) => call[1]))
    expect(stops.length).toBeGreaterThan(0)
    expect(stops.every((stop: string) => stop.startsWith('rgba(1, 2, 3,'))).toBe(true)
  })

  it('Given an emotion change to a new frame, When frames both load, Then it cross-fades with partial alpha, then settles', () => {
    const run = setup({ emotion: 'excited' })
    const next = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0.016)
    expect(next.blend).toBeGreaterThan(0)
    expect(next.blend).toBeLessThan(1)
    expect(run.buffer.drawImage.mock.calls[0]?.[0]).toBe(run.frames.idle)
    expect(run.buffer.drawImage.mock.calls[1]?.[0]).toBe(run.frames.excited)

    const settled = drawCharacter(run.surfaces, run.input, { ...next, blend: 0.99 }, 0.05)
    expect(settled.blend).toBe(1)
  })

  it('Given a long gap, When drawn, Then the step is capped so the cross-fade does not finish in one frame', () => {
    const run = setup({ emotion: 'surprised' })
    const next = drawCharacter(run.surfaces, run.input, emotionState('idle'), 60)
    expect(next.blend).toBeLessThan(1)
    expect(run.ctx.drawImage.mock.calls[0]?.[3]).toBeLessThanOrEqual(BUFFER_SIZE)
  })

  it('Given a pose that has not visibly moved, When drawn again, Then neither canvas is repainted', () => {
    const run = setup()
    const first = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0)
    const strips = run.ctx.drawImage.mock.calls.length
    const composed = run.buffer.drawImage.mock.calls.length
    expect(strips).toBe(32)

    drawCharacter(run.surfaces, run.input, first, 0)
    expect(run.ctx.drawImage.mock.calls.length).toBe(strips)
    expect(run.ctx.clearRect).toHaveBeenCalledTimes(1)
    expect(run.buffer.drawImage.mock.calls.length).toBe(composed)
  })

  it('Given a canvas cleared by a resize, When drawn with the same pose, Then the strips are drawn again', () => {
    const run = setup()
    const first = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0)
    drawCharacter(run.surfaces, run.input, { ...first, shown: null }, 0)
    expect(run.ctx.drawImage.mock.calls.length).toBe(64)
    expect(run.buffer.drawImage.mock.calls.length).toBe(1)
  })

  it('Given a bob under a pixel, When drawn, Then it is skipped, and a several-pixel bob repaints', () => {
    const run = setup()
    const first = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0)
    const base = run.ctx.drawImage.mock.calls.length
    drawCharacter(run.surfaces, run.input, { ...first, bobY: first.bobY + 0.0005 }, 0)
    expect(run.ctx.drawImage.mock.calls.length).toBe(base)
    drawCharacter(run.surfaces, run.input, { ...first, bobY: first.bobY + 0.05 }, 0)
    expect(run.ctx.drawImage.mock.calls.length).toBe(base * 2)
  })

  it('Given new landmarks with an unchanged pose, When drawn, Then the buffer is composed again', () => {
    const run = setup()
    const first = drawCharacter(run.surfaces, run.input, emotionState('idle'), 0)
    const moved = { ...BOT_1_LANDMARKS, mouthUV: [0.5, 0.3] as [number, number] }
    drawCharacter(run.surfaces, { ...run.input, landmarks: moved }, first, 0)
    expect(run.buffer.drawImage.mock.calls.length).toBe(2)
  })
})

describe('drawCharacter idle motion (FR-086)', () => {
  // Large dt settles the damped offsets onto the sampled targets.
  const settle = (motion: AvatarMotion, elapsed: number, reduced = false) => {
    const run = setup({ motion, elapsed, reduced })
    return drawCharacter(run.surfaces, run.input, emotionState('idle'), 100)
  }

  it('Given sway at its peak, When drawn, Then the body leans by under 2 degrees', () => {
    const state = settle({ idle: 'sway', blink: true }, 1.43)
    expect(state.tilt).toBeGreaterThan(0.02)
    expect(state.tilt).toBeLessThanOrEqual((2 * Math.PI) / 180)
  })

  it('Given none, When drawn at any moment, Then idle holds still', () => {
    const state = settle({ idle: 'none', blink: true }, 0.71)
    expect([state.bobY, state.tilt, state.topBendX]).toEqual([0, 0, 0])
  })

  it.each<AvatarMotion['idle']>(['none', 'float', 'sway'])('Given an idle motion of %s, When drawn mid-cycle, Then the body does not bulge', (idle) => {
    expect(settle({ idle, blink: true }, 0.71).breathBulge).toBe(0)
  })

  it('Given breathe, When drawn mid-cycle, Then the body bulges', () => {
    expect(settle({ idle: 'breathe', blink: true }, 0.71).breathBulge).toBeGreaterThan(0.9)
  })

  it('Given float and reduced motion, When drawn, Then every ambient offset is zero', () => {
    const state = settle({ idle: 'float', blink: true }, 0.71, true)
    expect([state.bobY, state.tilt, state.topBendX]).toEqual([0, 0, 0])
  })

  it('Given blink off, When drawn inside the blink window, Then the lids stay open', () => {
    const state = settle({ idle: 'float', blink: false }, 3.3)
    expect([state.blinkL, state.blinkR]).toEqual([0, 0])
  })

  it('Given a lean that moves the pose, When drawn again, Then the shown pose repaints', () => {
    const run = setup({ motion: { idle: 'sway', blink: true }, elapsed: 1.43 })
    const first = drawCharacter(run.surfaces, run.input, emotionState('idle'), 100)
    const base = run.ctx.drawImage.mock.calls.length
    drawCharacter(run.surfaces, { ...run.input, elapsed: 0 }, first, 100)
    expect(run.ctx.drawImage.mock.calls.length).toBe(base * 2)
  })
})
