import type { AvatarFrameKey } from '../../../shared/ipc-avatar'
import { ALL_AVATAR_EMOTIONS, AVATAR_FRAME_KEYS, isAvatarFrameKey } from './types'

const KNOWN_FRAME_FILES: Readonly<Record<AvatarFrameKey, string>> = {
  idle: 'idle.png',
  working: 'working.png',
  thinking: 'thinking.png',
  excited: 'excited.png',
  surprised: 'surprised.png',
  concerned: 'concerned.png'
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isUnit = (value: unknown): boolean => isNumber(value) && value >= 0 && value <= 1
const isTuple = (value: unknown, length: number, each: (item: unknown) => boolean): boolean => Array.isArray(value) && value.length === length && value.every(each)

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

const IDLE_MOTIONS: readonly unknown[] = ['none', 'breathe', 'float', 'sway']
const MOTION_KEYS: readonly string[] = ['idle', 'blink']

// An absent block or field means float and blink; a present one must be exactly what Rust accepts.
function motionProblem(value: unknown): string | null {
  if (value === undefined) return null
  const motion = record(value)
  if (!motion) return 'motion is not an object'
  if (Object.keys(motion).some((key) => !MOTION_KEYS.includes(key))) return 'motion has an unknown key'
  if (motion.idle !== undefined && !IDLE_MOTIONS.includes(motion.idle)) return 'motion.idle is not none, breathe, float or sway'
  if (motion.blink !== undefined && typeof motion.blink !== 'boolean') return 'motion.blink is not a boolean'
  return null
}

// Hidden controls and bidi/zero-width characters can reorder or disguise a name in the picker; the Rust validator refuses the same set.
const HIDDEN_CHARS = /[\p{Cc}\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\u{E0000}-\u{E007F}]/u

/** The first reason the wire manifest is unusable, or `null` when the character may render. */
export function manifestProblem(value: unknown): string | null {
  const manifest = record(value)
  if (!manifest) return 'manifest is not an object'
  if (manifest.schemaVersion !== '1.0.0') return 'unknown schemaVersion'
  if (manifest.source !== 'bundled' && manifest.source !== 'user') return 'source is not bundled or user'
  if (manifest.canvasResolution !== 512) return 'canvasResolution is not 512'
  if (typeof manifest.accentHex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(manifest.accentHex)) return 'accentHex is not #rrggbb'

  const crop = record(manifest.chatCrop)
  if (!crop || !isNumber(crop.scale) || !isNumber(crop.focusY)) return 'chatCrop is malformed'

  const landmarks = record(manifest.landmarks)
  if (!landmarks) return 'landmarks missing'
  for (const key of ['leftEyeUV', 'rightEyeUV', 'eyeRadiusUV', 'mouthUV', 'mouthRadiusUV']) {
    if (!isTuple(landmarks[key], 2, isUnit)) return `landmarks.${key} is not two UVs in [0, 1]`
  }
  if (!isTuple(landmarks.lidColorLinear, 3, isNumber)) return 'landmarks.lidColorLinear is not three numbers'

  const frames = record(manifest.frames)
  if (!frames) return 'frames missing'
  for (const key of AVATAR_FRAME_KEYS) {
    if (frames[key] !== KNOWN_FRAME_FILES[key]) return `frames.${key} is not a bundled file`
  }

  const emotionToFrame = record(manifest.emotionToFrame)
  if (!emotionToFrame) return 'emotionToFrame missing'
  for (const emotion of ALL_AVATAR_EMOTIONS) {
    if (!isAvatarFrameKey(emotionToFrame[emotion])) return `emotionToFrame.${emotion} is not a frame key`
  }
  for (const field of ['name', 'shortName']) {
    const text = manifest[field]
    if (typeof text === 'string' && HIDDEN_CHARS.test(text)) return `${field} has a control or hidden character`
  }
  return motionProblem(manifest.motion)
}
