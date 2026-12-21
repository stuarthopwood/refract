import type { AvatarEmotion, AvatarFrameKey, AvatarLandmarks, AvatarMotion } from '../../../shared/ipc-avatar'
import { sampleEmotionKinematics } from './presets'

/** Frames are drawn into a buffer of this many pixels before being sliced onto the visible canvas. */
export const BUFFER_SIZE = 512
const FULL_STRIPS = 32
const SMALL_STRIPS = 12
const SMALL_STRIP_MAX_CSS = 64
// A long gap (a pause, a throttled tab) must not fling the springs; the cap still clears a calm frame (100 ms plus timer lateness).
const MAX_DT_S = 0.14
// About 150 ms for a full cross-fade.
const CROSSFADE_RATE = 6.8
export const POP_DONE_S = 10

/** The slice of `CanvasRenderingContext2D` the character draws with, so a recording fake can stand in. */
export type CharacterCtx = Pick<
  CanvasRenderingContext2D,
  | 'setTransform'
  | 'clearRect'
  | 'save'
  | 'restore'
  | 'beginPath'
  | 'ellipse'
  | 'clip'
  | 'translate'
  | 'scale'
  | 'drawImage'
  | 'createRadialGradient'
  | 'createLinearGradient'
  | 'fillRect'
  | 'fill'
  | 'moveTo'
  | 'quadraticCurveTo'
  | 'stroke'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'imageSmoothingEnabled'
>

export type FrameImage = CanvasImageSource & { readonly complete: boolean; readonly naturalWidth: number }

export interface DrawSurfaces {
  /** The visible canvas; `pxSize` is its backing size in device pixels. */
  ctx: CharacterCtx
  pxSize: number
  /** The off-screen `BUFFER_SIZE` square the frame and its eye and mouth distortions are composed on. */
  buffer: CharacterCtx
  bufferImage: CanvasImageSource
}

export interface DrawInput {
  emotion: AvatarEmotion
  /** Seconds on the loop's clock; it drives the oscillators and the automatic blink. */
  elapsed: number
  /** Rendered size in CSS pixels; a small character gets fewer, cheaper strips. */
  cssSize: number
  /** The frame the emotion shows, as the manifest maps it; the one source for emotion to frame. */
  frameKey: AvatarFrameKey
  /** The eye-glow colour as 0 to 255 channels, from the manifest accent (see `accentRgb`). */
  glowRgb: readonly [number, number, number]
  landmarks: AvatarLandmarks
  /**
   * A static request: no motion, so zero offsets and no cross-fade; only `dimFactor` (the sleepy
   * versus idle difference) and the frame itself survive.
   */
  reduced: boolean
  images: Readonly<Record<AvatarFrameKey, FrameImage>>
  /** The manifest's idle motion and blink switch; absent reads as float and blinking. */
  motion?: AvatarMotion
}

export interface ComposedBuffer {
  key: string
  landmarks: AvatarLandmarks
}

export interface AnimationState {
  zoom: number
  zoomCenterY: number
  bobY: number
  squashX: number
  squashY: number
  topBendX: number
  /** Lean about the bottom centre in radians, drawn as a sideways shear that grows with height. */
  tilt: number
  breathBulge: number
  jitterX: number
  blinkL: number
  blinkR: number
  eyeScaleL: number
  eyeScaleR: number
  mouthBounce: number
  mouthSmile: number
  glowPulse: number
  dimFactor: number
  /** Seconds since the last emotion change, driving the squash overshoot; `POP_DONE_S` when settled. */
  popAge: number
  /** 0 to 1 progress of the cross-fade from `fromKey` to `toKey`. */
  blend: number
  fromKey: AvatarFrameKey
  toKey: AvatarFrameKey
  lastEmotion: AvatarEmotion
  /** What the buffer was last composed from, so identical inputs skip the 512 px repaint. */
  composed: ComposedBuffer | null
  /** What the visible canvas shows, to a device pixel; equal output skips the clear and the strips. `null` when it is blank. */
  shown: string | null
}

export function initialAnimationState(emotion: AvatarEmotion, frameKey: AvatarFrameKey): AnimationState {
  return {
    zoom: 1,
    zoomCenterY: 0.5,
    bobY: 0,
    squashX: 1,
    squashY: 1,
    topBendX: 0,
    tilt: 0,
    breathBulge: 0,
    jitterX: 0,
    blinkL: 0,
    blinkR: 0,
    eyeScaleL: 0,
    eyeScaleR: 0,
    mouthBounce: 0,
    mouthSmile: 0,
    glowPulse: 0.25,
    dimFactor: 1,
    popAge: POP_DONE_S,
    blend: 1,
    fromKey: frameKey,
    toKey: frameKey,
    lastEmotion: emotion,
    composed: null,
    shown: null
  }
}

/** Exponential approach to `target`: monotone and never past it, whatever `dt` is. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

const isReady = (image: FrameImage): boolean => image.complete && image.naturalWidth > 0

/** The 0 to 255 channels of a validated `#rrggbb` accent. */
export function accentRgb(accentHex: string): DrawInput['glowRgb'] {
  const value = Number.parseInt(accentHex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** The strip count for a rendered size. */
export function stripCount(cssSize: number): number {
  return cssSize <= SMALL_STRIP_MAX_CSS ? SMALL_STRIPS : FULL_STRIPS
}

function drawEye(buf: CharacterCtx, base: FrameImage, cx: number, cy: number, rx: number, ry: number, eyeScale: number, blink: number, lid: AvatarLandmarks['lidColorLinear'], glow: number, glowRgb: DrawInput['glowRgb']): void {
  if (Math.abs(eyeScale) > 0.02) {
    const sy = clamp(1 - eyeScale * 0.28, 0.65, 1.32)
    const sx = clamp(1 - eyeScale * 0.1, 0.85, 1.16)
    buf.save()
    buf.beginPath()
    buf.ellipse(cx, cy, rx * 1.18, ry * 1.22, 0, 0, Math.PI * 2)
    buf.clip()
    buf.translate(cx, cy)
    buf.scale(sx, sy)
    buf.translate(-cx, -cy)
    buf.drawImage(base, 0, 0, BUFFER_SIZE, BUFFER_SIZE)
    buf.restore()
  }

  if (glow > 0.25 && blink < 0.65) {
    buf.save()
    buf.globalCompositeOperation = 'lighter'
    // The glow colour is the manifest's accent, known only at runtime, so it cannot be a theme token.
    const gradient = buf.createRadialGradient(cx, cy, rx * 0.08, cx, cy, rx * 0.95)
    const alpha = clamp((glow - 0.25) * 0.24 * (1 - blink), 0, 0.26)
    const [gr, gg, gb] = glowRgb
    gradient.addColorStop(0, `rgba(${gr}, ${gg}, ${gb}, ${alpha.toFixed(3)})`)
    gradient.addColorStop(1, `rgba(${gr}, ${gg}, ${gb}, 0)`)
    buf.fillStyle = gradient
    buf.beginPath()
    buf.ellipse(cx, cy, rx * 1.05, ry * 1.05, 0, 0, Math.PI * 2)
    buf.fill()
    buf.restore()
  }

  if (blink > 0.02) {
    const r = Math.round(clamp(Math.pow(lid[0], 1 / 2.2) * 255, 28, 215))
    const g = Math.round(clamp(Math.pow(lid[1], 1 / 2.2) * 255, 28, 215))
    const b = Math.round(clamp(Math.pow(lid[2], 1 / 2.2) * 255, 28, 220))

    buf.save()
    buf.beginPath()
    buf.ellipse(cx, cy, rx * 1.06, ry * 1.06, 0, 0, Math.PI * 2)
    buf.clip()

    const lidBottomY = cy - ry * 1.08 + blink * (ry * 2.18)
    // Same: a lid shaded from the frame's own colour, so these literals are computed, not hand-picked.
    const lidGradient = buf.createLinearGradient(cx, cy - ry, cx, lidBottomY)
    lidGradient.addColorStop(0, `rgb(${Math.max(18, r - 28)}, ${Math.max(18, g - 28)}, ${Math.max(20, b - 26)})`)
    lidGradient.addColorStop(0.7, `rgb(${r}, ${g}, ${b})`)
    lidGradient.addColorStop(1, `rgb(${Math.min(240, r + 18)}, ${Math.min(240, g + 18)}, ${Math.min(245, b + 20)})`)

    buf.fillStyle = lidGradient
    buf.fillRect(cx - rx * 1.2, cy - ry * 1.2, rx * 2.4, Math.max(0, lidBottomY - (cy - ry * 1.2)))

    buf.strokeStyle = 'rgba(18, 22, 28, 0.85)'
    buf.lineWidth = Math.max(2.5, ry * 0.14)
    buf.beginPath()
    buf.moveTo(cx - rx * 1.05, lidBottomY - ry * 0.08)
    buf.quadraticCurveTo(cx, lidBottomY + ry * 0.14, cx + rx * 1.05, lidBottomY - ry * 0.08)
    buf.stroke()
    buf.restore()
  }
}

function drawMouth(buf: CharacterCtx, base: FrameImage, cx: number, cy: number, rx: number, ry: number, bounce: number, smile: number): void {
  if (Math.abs(bounce) < 0.03 && Math.abs(smile) < 0.08) return
  const sy = clamp(1 + bounce * 0.24, 0.78, 1.34)
  const sx = clamp(1 + smile * 0.09 - bounce * 0.05, 0.88, 1.14)
  const dy = -smile * ry * 0.16

  buf.save()
  buf.beginPath()
  buf.ellipse(cx, cy, rx * 1.25, ry * 1.35, 0, 0, Math.PI * 2)
  buf.clip()
  buf.translate(cx, cy + dy)
  buf.scale(sx, sy)
  buf.translate(-cx, -cy)
  buf.drawImage(base, 0, 0, BUFFER_SIZE, BUFFER_SIZE)
  buf.restore()
}

function advance(state: AnimationState, input: DrawInput, dt: number): AnimationState {
  const next = { ...state }
  const { emotion, reduced } = input

  if (emotion !== next.lastEmotion) {
    next.lastEmotion = emotion
    next.popAge = reduced ? POP_DONE_S : 0
  }

  let desiredKey = input.frameKey
  if (!reduced && emotion === 'listening') {
    // The talking mouth is a frame swap; an eased distortion alone would not open it.
    const talk = Math.sin(input.elapsed * 8.5) * Math.cos(input.elapsed * 3.1)
    desiredKey = talk > 0.32 ? 'excited' : 'idle'
  }
  if (desiredKey !== next.toKey) {
    next.fromKey = next.toKey
    next.toKey = desiredKey
    next.blend = reduced ? 1 : 0
  }
  if (next.blend < 1) next.blend = Math.min(1, next.blend + dt * CROSSFADE_RATE)

  const targets = sampleEmotionKinematics(emotion, input.elapsed, reduced, input.motion)
  const targetZoom = 1
  const targetZoomCenterY = 0.5

  if (reduced) {
    Object.assign(next, {
      zoom: targetZoom,
      zoomCenterY: targetZoomCenterY,
      bobY: 0,
      squashX: 1,
      squashY: 1,
      topBendX: 0,
      tilt: 0,
      breathBulge: 0,
      jitterX: 0,
      blinkL: 0,
      blinkR: 0,
      eyeScaleL: 0,
      eyeScaleR: 0,
      mouthBounce: 0,
      mouthSmile: 0,
      glowPulse: 0,
      dimFactor: targets.dimFactor
    })
    return next
  }

  next.popAge = Math.min(next.popAge + dt, POP_DONE_S)
  const popOffset = next.popAge < 1.8 ? Math.exp(-7.5 * next.popAge) * Math.sin(20 * next.popAge) * 0.11 : 0
  const springSquashY = clamp(targets.squashY + popOffset, 0.82, 1.22)
  const springSquashX = clamp(targets.squashX - popOffset * 0.75, 0.82, 1.22)

  next.zoom = damp(next.zoom, targetZoom, 10, dt)
  next.zoomCenterY = damp(next.zoomCenterY, targetZoomCenterY, 10, dt)
  next.bobY = damp(next.bobY, targets.bobY, 10, dt)
  next.squashX = clamp(damp(next.squashX, springSquashX, 14, dt), 0.8, 1.25)
  next.squashY = clamp(damp(next.squashY, springSquashY, 14, dt), 0.8, 1.25)
  next.topBendX = damp(next.topBendX, targets.topBendX, 10, dt)
  next.tilt = damp(next.tilt, targets.tilt, 10, dt)
  next.breathBulge = input.motion?.idle === 'breathe' ? Math.sin(input.elapsed * 2.2) : 0
  next.jitterX = targets.jitterX
  next.blinkL = damp(next.blinkL, targets.blinkL, 22, dt)
  next.blinkR = damp(next.blinkR, targets.blinkR, 22, dt)
  next.eyeScaleL = damp(next.eyeScaleL, targets.eyeScaleL, 10, dt)
  next.eyeScaleR = damp(next.eyeScaleR, targets.eyeScaleR, 10, dt)
  next.mouthBounce = damp(next.mouthBounce, targets.mouthBounce, 20, dt)
  next.mouthSmile = damp(next.mouthSmile, targets.mouthSmile, 10, dt)
  next.glowPulse = damp(next.glowPulse, targets.glowPulse, 10, dt)
  next.dimFactor = damp(next.dimFactor, targets.dimFactor, 10, dt)
  return next
}

/**
 * Advances the animation by `dtSeconds` and draws one frame onto `surfaces.ctx`; returns the next
 * state. A frame whose image has not loaded is skipped in favour of the previous one, and with
 * neither loaded only the state moves.
 */
export function drawCharacter(surfaces: DrawSurfaces, input: DrawInput, state: AnimationState, dtSeconds: number): AnimationState {
  const dt = clamp(dtSeconds, 0, MAX_DT_S)
  const next = advance(state, input, dt)
  const { ctx, buffer, bufferImage, pxSize } = surfaces
  const { landmarks: lm, cssSize } = input

  const imgFrom = input.images[next.fromKey]
  const imgTo = input.images[next.toKey]
  const toReady = isReady(imgTo)
  const fromReady = isReady(imgFrom)
  const active = toReady ? imgTo : fromReady ? imgFrom : null
  if (!active) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, pxSize, pxSize)
    next.shown = null
    return next
  }

  const smoothBlend = next.blend * next.blend * (3 - 2 * next.blend)
  const blending = toReady && fromReady && smoothBlend < 0.99 && next.fromKey !== next.toKey
  const key = composeKey(next, input, toReady ? next.toKey : next.fromKey, blending ? smoothBlend : null)
  const bufferChanged = next.composed?.key !== key || next.composed.landmarks !== lm

  const margin = pxSize * 0.085
  const drawArea = pxSize - margin * 2
  const shown = shownKey(key, pxSize, next, drawArea)
  // The idle poses drift by fractions of a pixel; a frame that looks the same as the last is not repainted.
  if (shown === next.shown && !bufferChanged) return next
  next.shown = shown

  if (bufferChanged) {
    composeBuffer(buffer, input, next, active, imgFrom, imgTo, blending ? smoothBlend : null)
    next.composed = { key, landmarks: lm }
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, pxSize, pxSize)

  const centerX = pxSize * 0.5
  const bottomAnchorY = pxSize - margin

  const srcSpan = BUFFER_SIZE / Math.max(next.zoom, 1)
  const srcX = clamp(BUFFER_SIZE * 0.5 - srcSpan * 0.5, 0, BUFFER_SIZE - srcSpan)
  const srcY = clamp(BUFFER_SIZE * next.zoomCenterY - srcSpan * 0.5, 0, BUFFER_SIZE - srcSpan)

  const strips = stripCount(cssSize)
  const srcStep = srcSpan / strips
  const dstBaseH = drawArea * next.squashY
  const dstStep = dstBaseH / strips
  const bobPx = -next.bobY * drawArea
  const jitterPx = next.jitterX * drawArea

  // Each strip shifts sideways by an amount growing toward the top, which bends the admiral hat.
  for (let i = 0; i < strips; i++) {
    const sy = srcY + i * srcStep
    const hNorm = 1 - (i + 0.5) / strips
    const midBell = Math.sin(hNorm * Math.PI)

    const bendPx = next.topBendX * drawArea * hNorm * hNorm
    const dstW = drawArea * next.squashX * (1 + next.breathBulge * midBell * 0.026)
    const dx = centerX - dstW * 0.5 + bendPx + jitterPx + next.tilt * hNorm * dstBaseH
    const dy = bottomAnchorY - dstBaseH + i * dstStep + bobPx

    // Adjacent strips overlap by a pixel so scaling leaves no seams.
    const overlapSrc = i < strips - 1 ? 1.2 : 0
    const overlapDst = i < strips - 1 ? 0.9 : 0
    ctx.drawImage(bufferImage, srcX, sy, srcSpan, Math.min(srcStep + overlapSrc, BUFFER_SIZE - sy), dx, dy, dstW, dstStep + overlapDst)
  }

  return next
}

/** Where the strips land, in device pixels: two equal keys paint nearly the same picture. Idle sway moves under 3 px, so a half-pixel key repainted nearly every calm frame. */
function shownKey(bufferKey: string, pxSize: number, s: AnimationState, drawArea: number): string {
  const px = (v: number): number => Math.round(v)
  const hat = s.topBendX * drawArea
  const bulge = s.breathBulge * 0.026 * drawArea * s.squashX
  return `${bufferKey}|${pxSize}|${px(s.squashY * drawArea)}|${px(s.squashX * drawArea)}|${px(s.bobY * drawArea)}|${px(s.jitterX * drawArea)}|${px(hat)}|${px(bulge)}|${px(s.tilt * drawArea)}|${Math.round(s.zoom * 100)}/${Math.round(s.zoomCenterY * 100)}`
}

const quantize = (value: number, steps: number): number => Math.round(value * steps)

/**
 * Everything the buffer's pixels depend on, rounded to what the eye can tell apart (a lid step under
 * 1% or a glow step under one 8-bit alpha level moves less than a pixel); two equal keys mean the
 * buffer already shows the frame.
 */
function composeKey(s: AnimationState, input: DrawInput, activeKey: AvatarFrameKey, blend: number | null): string {
  const eye = (scale: number, blink: number): string => {
    // The idle glow swings under 4% alpha, so a step of 1/64 hides it from the key without changing the picture.
    const glow = s.glowPulse > 0.25 && blink < 0.65 ? quantize(clamp((s.glowPulse - 0.25) * 0.24 * (1 - blink), 0, 0.26), 64) : 0
    return `${Math.abs(scale) > 0.02 ? quantize(scale, 100) : 0}/${blink > 0.02 ? quantize(blink, 100) : 0}/${glow}`
  }
  const mouthIdle = Math.abs(s.mouthBounce) < 0.03 && Math.abs(s.mouthSmile) < 0.08
  const mouth = mouthIdle ? 0 : `${quantize(s.mouthBounce, 100)}/${quantize(s.mouthSmile, 100)}`
  const dim = s.dimFactor < 0.99 ? quantize(clamp(1 - s.dimFactor, 0, 0.35), 255) : 0
  const frame = blend === null ? activeKey : `${s.fromKey}>${s.toKey}@${quantize(blend, 255)}`
  return `${frame}|${eye(s.eyeScaleL, s.blinkL)}|${eye(s.eyeScaleR, s.blinkR)}|${mouth}|${dim}|${input.glowRgb.join(',')}`
}

/** Draws the frame, then the eye, mouth and dim distortions, onto the off-screen buffer. */
function composeBuffer(buffer: CharacterCtx, input: DrawInput, next: AnimationState, active: FrameImage, imgFrom: FrameImage, imgTo: FrameImage, blend: number | null): void {
  const lm = input.landmarks
  buffer.setTransform(1, 0, 0, 1, 0, 0)
  buffer.clearRect(0, 0, BUFFER_SIZE, BUFFER_SIZE)

  if (blend !== null) {
    buffer.globalAlpha = 1
    buffer.drawImage(imgFrom, 0, 0, BUFFER_SIZE, BUFFER_SIZE)
    buffer.globalAlpha = blend
    buffer.drawImage(imgTo, 0, 0, BUFFER_SIZE, BUFFER_SIZE)
    buffer.globalAlpha = 1
  } else {
    buffer.globalAlpha = 1
    buffer.drawImage(active, 0, 0, BUFFER_SIZE, BUFFER_SIZE)
  }

  const eyeRx = lm.eyeRadiusUV[0] * BUFFER_SIZE
  const eyeRy = lm.eyeRadiusUV[1] * BUFFER_SIZE
  // UV has its origin bottom-left; the canvas has it top-left.
  drawEye(buffer, active, lm.leftEyeUV[0] * BUFFER_SIZE, (1 - lm.leftEyeUV[1]) * BUFFER_SIZE, eyeRx, eyeRy, next.eyeScaleL, next.blinkL, lm.lidColorLinear, next.glowPulse, input.glowRgb)
  drawEye(buffer, active, lm.rightEyeUV[0] * BUFFER_SIZE, (1 - lm.rightEyeUV[1]) * BUFFER_SIZE, eyeRx, eyeRy, next.eyeScaleR, next.blinkR, lm.lidColorLinear, next.glowPulse, input.glowRgb)
  drawMouth(buffer, active, lm.mouthUV[0] * BUFFER_SIZE, (1 - lm.mouthUV[1]) * BUFFER_SIZE, lm.mouthRadiusUV[0] * BUFFER_SIZE, lm.mouthRadiusUV[1] * BUFFER_SIZE, next.mouthBounce, next.mouthSmile)

  if (next.dimFactor < 0.99) {
    buffer.save()
    buffer.globalCompositeOperation = 'source-atop'
    buffer.fillStyle = `rgba(6, 8, 14, ${clamp(1 - next.dimFactor, 0, 0.35).toFixed(3)})`
    buffer.fillRect(0, 0, BUFFER_SIZE, BUFFER_SIZE)
    buffer.restore()
  }
}
