import type { AvatarEmotion, AvatarFrameKey, AvatarLandmarks } from '../../../shared/ipc-avatar'
import { accentRgb, drawCharacter, initialAnimationState } from './drawCharacter'
import type { AnimationState, CharacterCtx, DrawInput, FrameImage } from './drawCharacter'
import { CALM_FRAME_INTERVAL_MS, createFrameLoop, MIN_FRAME_INTERVAL_MS } from './useCharacterLoopGate'
import type { LoopMode } from './useCharacterLoopGate'

/** The character's rendered size in CSS pixels. */
export const CHARACTER_CSS_SIZE = 96
// A 3x display would quadruple the strip draws for no visible gain at this size.
const MAX_DPR = 2

/** The drawing surfaces the renderer needs; the component supplies the real canvases. */
export interface RenderTarget {
  ctx: CharacterCtx
  buffer: CharacterCtx
  bufferImage: CanvasImageSource
  /** Sets the visible canvas's backing size in device pixels; this clears it. */
  resize(pxSize: number): void
}

export interface CharacterView {
  /** The selected character's decoded frames; a swap of character swaps these with the landmarks and accent, never one without the other. */
  images: Readonly<Record<AvatarFrameKey, FrameImage>>
  emotion: AvatarEmotion
  /** The frame Rust picked for this emotion; drawn as is. */
  frameKey: AvatarFrameKey
  /** The manifest's frame for `idle`, which a forced-colours character always shows. */
  idleFrameKey: AvatarFrameKey
  landmarks: AvatarLandmarks
  /** The manifest's `#rrggbb` accent, used for the eye glow. */
  accentHex: string
  mode: LoopMode
  /** True only while the animated loop should run; anything else draws a single frame. */
  animate: boolean
}

export interface CharacterRenderer {
  update(view: CharacterView): void
  /** Redraws a static frame, for a frame image that finished loading after the last draw. */
  redraw(): void
  dispose(): void
}

export interface RendererDeps {
  target: RenderTarget
  devicePixelRatio(): number
}

/** The two rest poses move only by slow sines, so 20 fps looks the same; every other emotion keeps 30 fps. */
export function frameIntervalMs(emotion: AvatarEmotion): number {
  return emotion === 'idle' || emotion === 'sleepy' ? CALM_FRAME_INTERVAL_MS : MIN_FRAME_INTERVAL_MS
}

export function backingSize(devicePixelRatio: number): number {
  return Math.round(CHARACTER_CSS_SIZE * Math.min(devicePixelRatio || 1, MAX_DPR))
}

/** Calls `onChange` when the device pixel ratio changes (a window dragged to another display, a zoom); returns the stop. */
export function watchDevicePixelRatio(read: () => number, onChange: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined
  let stopCurrent = (): void => undefined
  let stopped = false
  // A `resolution` query only fires when it stops matching, so it is re-armed for each new ratio.
  const arm = (): void => {
    const query = matchMedia(`(resolution: ${read()}dppx)`)
    const listener = (): void => {
      if (stopped) return
      stopCurrent()
      arm()
      onChange()
    }
    query.addEventListener('change', listener)
    stopCurrent = () => query.removeEventListener('change', listener)
  }
  arm()
  return () => {
    stopped = true
    stopCurrent()
  }
}

/**
 * Drives one character canvas without React: an animated loop while the gate allows it, otherwise
 * one static frame per change. A forced-colours character always shows the idle frame.
 */
export function createCharacterRenderer(deps: RendererDeps): CharacterRenderer {
  const { target } = deps
  let view: CharacterView | null = null
  let state: AnimationState | null = null
  let pxSize = 0
  let originMs: number | null = null
  let glowRgb: DrawInput['glowRgb'] = [0, 0, 0]

  const surfaces = { ctx: target.ctx, buffer: target.buffer, bufferImage: target.bufferImage }
  const input = (current: CharacterView, reduced: boolean, elapsed: number): DrawInput => {
    const forced = current.mode === 'forced-colors'
    return {
      emotion: forced ? 'idle' : current.emotion,
      elapsed,
      cssSize: CHARACTER_CSS_SIZE,
      frameKey: forced ? current.idleFrameKey : current.frameKey,
      glowRgb,
      landmarks: current.landmarks,
      reduced,
      images: current.images
    }
  }
  const draw = (current: CharacterView, reduced: boolean, elapsed: number, dt: number): void => {
    state = drawCharacter({ ...surfaces, pxSize }, input(current, reduced, elapsed), state ?? initialAnimationState(current.emotion, current.frameKey), dt)
  }
  const drawStatic = (): void => {
    if (view) draw(view, true, 0, 0)
  }

  const loop = createFrameLoop(
    (nowMs, dtMs) => {
      if (!view) return
      originMs ??= nowMs
      draw(view, false, (nowMs - originMs) / 1000, dtMs / 1000)
    },
    () => (view ? frameIntervalMs(view.emotion) : MIN_FRAME_INTERVAL_MS)
  )

  const applyDpr = (): void => {
    const next = backingSize(deps.devicePixelRatio())
    if (next === pxSize) return
    pxSize = next
    target.resize(next)
    // Resizing clears the canvas; the next frame must repaint even if the pose has not moved. A running loop does so itself, a static one now.
    if (state) state = { ...state, shown: null }
    if (view && !view.animate) drawStatic()
  }
  applyDpr()
  const stopDprWatch = watchDevicePixelRatio(deps.devicePixelRatio, applyDpr)

  return {
    update(next) {
      // The pose cache keys on the pose, not the frames, so a swap of character must repaint the same pose.
      if (view && view.images !== next.images && state) state = { ...state, shown: null }
      view = next
      glowRgb = accentRgb(next.accentHex)
      loop.setRunning(next.animate)
      if (!next.animate) drawStatic()
    },
    redraw() {
      if (view && !view.animate) drawStatic()
    },
    dispose() {
      stopDprWatch()
      loop.dispose()
      view = null
    }
  }
}
