import type { AvatarEmotion, AvatarFrameKey, AvatarLandmarks } from '../../../shared/ipc-avatar'

/** Landmarks of the bundled frames in UV space (origin bottom-left); the manifest carries the same numbers. */
export const SKIPPY_HYBRID_LANDMARKS: AvatarLandmarks = {
  leftEyeUV: [0.405, 0.468],
  rightEyeUV: [0.595, 0.468],
  eyeRadiusUV: [0.082, 0.072],
  mouthUV: [0.5, 0.318],
  mouthRadiusUV: [0.135, 0.055],
  lidColorLinear: [0.22, 0.24, 0.28]
}

/** Tighter face framing for small rows. */
export const SKIPPY_CHAT_CROP = { scale: 1.32, focusY: 0.49 } as const

// The one table; specs/152-personal-agent-character-2512/contracts/emotion-to-frame.json mirrors it for Rust.
export const EMOTION_TO_FRAME_KEY: Record<AvatarEmotion, AvatarFrameKey> = {
  idle: 'idle',
  happy: 'idle',
  listening: 'idle',
  working: 'working',
  thinking: 'thinking',
  waiting: 'thinking',
  smug: 'thinking',
  excited: 'excited',
  amused: 'excited',
  surprised: 'surprised',
  confused: 'surprised',
  concerned: 'concerned',
  sad: 'concerned',
  sleepy: 'idle'
}

export interface EmotionKinematicTargets {
  bobY: number
  topBendX: number
  squashX: number
  squashY: number
  jitterX: number
  blinkL: number
  blinkR: number
  eyeScaleL: number
  eyeScaleR: number
  mouthBounce: number
  mouthSmile: number
  glowPulse: number
  dimFactor: number
}

// A blink lasts 0.14 s of every 3.4 s; it runs on wall time even when motion is reduced, because a
// static draw never samples past the first frame.
const BLINK_PERIOD_S = 3.4
const BLINK_START_S = 3.24
const BLINK_END_S = 3.38

/**
 * Emotion-distinct organic distortion targets at `elapsed` seconds; `reducedMotion` freezes the
 * oscillators and keeps only the pose.
 */
export function sampleEmotionKinematics(emotion: AvatarEmotion, elapsed: number, reducedMotion = false): EmotionKinematicTargets {
  const t = reducedMotion ? 0 : elapsed
  const blinkCycle = elapsed % BLINK_PERIOD_S
  const autoBlink = blinkCycle > BLINK_START_S && blinkCycle < BLINK_END_S ? 1.0 : 0.0

  const out: EmotionKinematicTargets = {
    bobY: Math.sin(t * 2.2) * 0.022,
    topBendX: Math.sin(t * 1.4) * 0.032,
    squashX: 1.0,
    squashY: 1.0,
    jitterX: 0.0,
    blinkL: autoBlink,
    blinkR: autoBlink,
    eyeScaleL: 0.0,
    eyeScaleR: 0.0,
    mouthBounce: 0.0,
    mouthSmile: 0.0,
    glowPulse: 0.25 + 0.15 * Math.sin(t * 3.0),
    dimFactor: 1.0
  }

  switch (emotion) {
    case 'idle':
      break
    case 'happy':
      out.bobY = Math.sin(t * 3.4) * 0.032
      out.mouthSmile = 0.9
      out.glowPulse = 0.48
      break
    case 'listening': {
      const syllable = reducedMotion ? 0.35 : Math.abs(Math.sin(t * 11.0)) * (0.45 + 0.55 * Math.cos(t * 4.3))
      out.mouthBounce = syllable * 1.25
      out.topBendX = -0.05 + Math.sin(t * 2.4) * 0.025
      out.squashY = 1.0 + syllable * 0.032
      out.squashX = 1.0 - syllable * 0.018
      out.glowPulse = 0.6 + syllable * 0.35
      break
    }
    case 'working': {
      const pulse = reducedMotion ? 0.4 : Math.abs(Math.sin(t * 8.0))
      out.bobY = Math.sin(t * 6.5) * 0.018
      out.squashX = 1.028 + pulse * 0.014
      out.squashY = 0.98 - pulse * 0.012
      out.topBendX = Math.sin(t * 3.5) * 0.028
      out.mouthBounce = pulse * 0.4
      out.glowPulse = 0.92 + pulse * 0.35
      break
    }
    case 'thinking':
      out.topBendX = 0.075 + Math.sin(t * 1.1) * 0.02
      out.blinkL = Math.max(autoBlink, 0.25)
      break
    case 'waiting':
      out.topBendX = Math.sin(t * 2.8) * 0.085
      out.blinkL = Math.max(autoBlink, 0.44)
      out.blinkR = Math.max(autoBlink, 0.44)
      out.mouthSmile = -0.5
      break
    case 'smug':
      out.blinkR = 0.96
      out.blinkL = Math.max(autoBlink, 0.22)
      out.topBendX = -0.075
      out.squashY = 1.035
      out.mouthSmile = 0.95
      break
    case 'excited': {
      const bounce = reducedMotion ? 0.5 : Math.abs(Math.sin(t * 7.2))
      out.bobY = bounce * 0.075
      out.squashY = 0.94 + bounce * 0.11
      out.squashX = 1.06 - bounce * 0.08
      out.topBendX = Math.sin(t * 7.2) * 0.055
      out.mouthBounce = 0.55 + bounce * 0.7
      out.glowPulse = 0.95
      break
    }
    case 'amused': {
      const giggle = reducedMotion ? 0.45 : Math.abs(Math.sin(t * 10.5))
      out.bobY = giggle * 0.042
      out.squashY = 0.965 + giggle * 0.055
      out.squashX = 1.035 - giggle * 0.04
      out.blinkL = 0.58
      out.blinkR = 0.58
      out.mouthBounce = giggle * 0.85
      out.mouthSmile = 1.0
      break
    }
    case 'surprised':
      out.bobY = 0.048
      out.squashY = 1.065
      out.squashX = 0.945
      out.eyeScaleL = -0.7
      out.eyeScaleR = -0.7
      out.mouthBounce = 0.8 + Math.sin(t * 8.0) * 0.2
      out.jitterX = reducedMotion ? 0 : Math.sin(t * 22.0) * 0.01
      out.blinkL = 0.0
      out.blinkR = 0.0
      out.glowPulse = 0.88
      break
    case 'confused':
      out.topBendX = -0.095 + Math.sin(t * 2.2) * 0.022
      out.eyeScaleL = 0.85
      out.eyeScaleR = -0.68
      out.blinkL = 0.34
      out.mouthBounce = Math.sin(t * 5.0) * 0.35
      break
    case 'concerned':
      out.bobY = -0.028 + Math.sin(t * 1.4) * 0.012
      out.squashY = 0.955
      out.squashX = 1.035
      out.topBendX = -0.04
      out.dimFactor = 0.93
      break
    case 'sad':
      out.bobY = -0.052 + Math.sin(t * 1.1) * 0.015
      out.squashY = 0.92
      out.squashX = 1.06
      out.blinkL = Math.max(autoBlink, 0.3)
      out.blinkR = Math.max(autoBlink, 0.3)
      out.mouthSmile = -0.85
      out.dimFactor = 0.86
      out.glowPulse = 0.06
      break
    case 'sleepy':
      out.bobY = -0.035 + Math.sin(t * 1.05) * 0.024
      out.topBendX = 0.08 + Math.sin(t * 1.05) * 0.025
      out.squashY = 0.935 + Math.sin(t * 1.05) * 0.022
      out.squashX = 1.05 - Math.sin(t * 1.05) * 0.018
      out.blinkL = 1.0
      out.blinkR = 1.0
      out.dimFactor = 0.82
      out.glowPulse = 0.04
      break
  }

  return out
}
