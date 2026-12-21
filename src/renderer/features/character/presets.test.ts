import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AvatarEmotion, AvatarMotion } from '../../../shared/ipc-avatar'
import { EMOTION_TO_FRAME_KEY, sampleEmotionKinematics } from './presets'
import type { EmotionKinematicTargets } from './presets'
import { ALL_AVATAR_EMOTIONS, AVATAR_FRAME_KEYS, isAvatarEmotion, isAvatarFrameKey, isRestEmotion, REACTION_EMOTIONS, REST_EMOTIONS } from './types'

const CONTRACT = join(__dirname, '../../../../specs/152-personal-agent-character-2512/contracts/emotion-to-frame.json')
// The fixture is a checked-in file the cast describes; the assertions below fail if its shape drifts.
const contract: { emotionToFrame: Record<string, string> } = JSON.parse(readFileSync(CONTRACT, 'utf8'))
const contractTable = contract.emotionToFrame

// Outside the 0.14 s blink window of the 3.4 s cycle, so a pose is read without an automatic blink.
const POSE_TIME = 1.0
const sample = (emotion: AvatarEmotion, elapsed = POSE_TIME, reduced = false): EmotionKinematicTargets => sampleEmotionKinematics(emotion, elapsed, reduced)

describe('emotion to frame table (SC-001)', () => {
  it.each(Object.entries(contractTable))('Given %s, When its frame is looked up, Then it is the contract frame %s', (emotion, frame) => {
    expect(EMOTION_TO_FRAME_KEY[emotion as AvatarEmotion]).toBe(frame)
  })

  it('Given the contract, When compared with the emotion list, Then both name the same 14 emotions', () => {
    expect(Object.keys(contractTable).sort()).toEqual([...ALL_AVATAR_EMOTIONS].sort())
    expect(ALL_AVATAR_EMOTIONS).toHaveLength(14)
    expect(Object.keys(EMOTION_TO_FRAME_KEY).sort()).toEqual([...ALL_AVATAR_EMOTIONS].sort())
  })

  it('Given the table, When every frame is collected, Then all six frame keys are used and none is unknown', () => {
    expect(new Set(Object.values(EMOTION_TO_FRAME_KEY))).toEqual(new Set(AVATAR_FRAME_KEYS))
  })

  it('Given the rest and reaction lists, When joined, Then they split the 14 emotions without overlap', () => {
    expect(REST_EMOTIONS).toHaveLength(7)
    expect(REACTION_EMOTIONS).toHaveLength(7)
    expect(new Set([...REST_EMOTIONS, ...REACTION_EMOTIONS]).size).toBe(14)
  })
})

describe('emotion guards', () => {
  it.each([...ALL_AVATAR_EMOTIONS])('Given %s, When guarded, Then it is accepted as an emotion', (emotion) => {
    expect(isAvatarEmotion(emotion)).toBe(true)
  })

  // Mutation: `emotion in table` would accept the inherited keys `constructor` and `__proto__`.
  it.each(['', 'Idle', 'angry', 'constructor', '__proto__', 'toString', 7, null, undefined, {}, ['idle']])('Given %j, When guarded, Then it is rejected', (value) => {
    expect(isAvatarEmotion(value)).toBe(false)
    expect(isRestEmotion(value)).toBe(false)
    expect(isAvatarFrameKey(value)).toBe(false)
  })

  it('Given a reaction, When guarded as a rest emotion, Then it is rejected', () => {
    expect(isRestEmotion('thinking')).toBe(true)
    expect(isRestEmotion('happy')).toBe(false)
  })

  it('Given a frame key, When guarded, Then only the six frames pass', () => {
    expect(AVATAR_FRAME_KEYS.every(isAvatarFrameKey)).toBe(true)
    expect(isAvatarFrameKey('happy')).toBe(false)
  })
})

describe('sampleEmotionKinematics ranges', () => {
  const times = Array.from({ length: 240 }, (_, i) => i * 0.05)

  it.each([...ALL_AVATAR_EMOTIONS])('Given %s over 12 s, When sampled with and without reduced motion, Then every target stays in the drawable range', (emotion) => {
    for (const reduced of [false, true]) {
      for (const elapsed of times) {
        const k = sample(emotion, elapsed, reduced)
        for (const value of Object.values(k)) expect(Number.isFinite(value)).toBe(true)
        // The draw loop clamps squash to 0.8-1.25; a target outside it would be silently flattened.
        expect(k.squashX).toBeGreaterThanOrEqual(0.8)
        expect(k.squashX).toBeLessThanOrEqual(1.25)
        expect(k.squashY).toBeGreaterThanOrEqual(0.8)
        expect(k.squashY).toBeLessThanOrEqual(1.25)
        expect(Math.abs(k.bobY)).toBeLessThanOrEqual(0.1)
        expect(Math.abs(k.topBendX)).toBeLessThanOrEqual(0.12)
        expect(Math.abs(k.jitterX)).toBeLessThanOrEqual(0.011)
        for (const blink of [k.blinkL, k.blinkR]) {
          expect(blink).toBeGreaterThanOrEqual(0)
          expect(blink).toBeLessThanOrEqual(1)
        }
        for (const scale of [k.eyeScaleL, k.eyeScaleR, k.mouthSmile]) expect(Math.abs(scale)).toBeLessThanOrEqual(1)
        expect(k.mouthBounce).toBeGreaterThanOrEqual(-0.5)
        expect(k.mouthBounce).toBeLessThanOrEqual(1.5)
        expect(k.glowPulse).toBeGreaterThanOrEqual(0)
        expect(k.glowPulse).toBeLessThanOrEqual(1.4)
        expect(k.dimFactor).toBeGreaterThan(0)
        expect(k.dimFactor).toBeLessThanOrEqual(1)
      }
    }
  })
})

describe('sampleEmotionKinematics poses', () => {
  it('Given the 14 emotions at one moment, When sampled, Then no two share a pose', () => {
    const poses = ALL_AVATAR_EMOTIONS.map((emotion) => JSON.stringify(sample(emotion)))
    expect(new Set(poses).size).toBe(14)
  })

  it('Given sleepy, When sampled, Then both lids are shut and the body is the dimmest', () => {
    const k = sample('sleepy')
    expect([k.blinkL, k.blinkR]).toEqual([1, 1])
    expect(k.dimFactor).toBe(0.82)
    for (const emotion of ALL_AVATAR_EMOTIONS) expect(sample(emotion).dimFactor).toBeGreaterThanOrEqual(k.dimFactor)
  })

  it('Given sad and concerned, When sampled, Then sad frowns and both dim below idle', () => {
    expect(sample('sad').mouthSmile).toBeLessThan(0)
    expect(sample('sad').dimFactor).toBeLessThan(sample('concerned').dimFactor)
    expect(sample('concerned').dimFactor).toBeLessThan(sample('idle').dimFactor)
  })

  it('Given the smiling emotions, When sampled, Then they smile and waiting does not', () => {
    for (const emotion of ['happy', 'smug', 'amused'] as const) expect(sample(emotion).mouthSmile).toBeGreaterThan(0.8)
    expect(sample('waiting').mouthSmile).toBeLessThan(0)
  })

  it('Given surprised, When sampled, Then both eyes widen, the lids are open and the body stretches tall', () => {
    const k = sample('surprised')
    expect(k.eyeScaleL).toBeLessThan(0)
    expect(k.eyeScaleR).toBe(k.eyeScaleL)
    expect([k.blinkL, k.blinkR]).toEqual([0, 0])
    expect(k.squashY).toBeGreaterThan(1)
    expect(k.squashX).toBeLessThan(1)
  })

  it('Given smug and confused, When sampled, Then the face is lopsided', () => {
    // Mutation: copying the left eye onto the right turns the smirk and the double take symmetric.
    const smug = sample('smug')
    expect(smug.blinkR).toBeGreaterThan(smug.blinkL)
    const confused = sample('confused')
    expect(Math.sign(confused.eyeScaleL)).not.toBe(Math.sign(confused.eyeScaleR))
  })

  it('Given working and listening, When sampled over time, Then the mouth and glow move', () => {
    for (const emotion of ['working', 'listening'] as const) {
      const mouths = new Set([0.1, 0.2, 0.3, 0.45].map((t) => sample(emotion, t).mouthBounce))
      expect(mouths.size).toBeGreaterThan(1)
    }
    expect(sample('working').glowPulse).toBeGreaterThan(sample('idle').glowPulse)
  })

  it('Given idle, When it passes the blink window, Then both lids close and open again', () => {
    expect(sample('idle', 3.3).blinkL).toBe(1)
    expect(sample('idle', 3.3).blinkR).toBe(1)
    expect(sample('idle', 3.5).blinkL).toBe(0)
    expect(sample('idle', 3.3 + 3.4).blinkL).toBe(1)
  })

  it('Given a held blink floor, When the blink window passes, Then thinking keeps its half-shut left lid', () => {
    expect(sample('thinking', POSE_TIME).blinkL).toBe(0.25)
    expect(sample('thinking', POSE_TIME).blinkR).toBe(0)
    expect(sample('thinking', 3.3).blinkL).toBe(1)
  })
})

describe('sampleEmotionKinematics with reduced motion', () => {
  it.each([...ALL_AVATAR_EMOTIONS])('Given %s, When sampled at two moments, Then reduced motion returns the same pose', (emotion) => {
    expect(sample(emotion, 1.0, true)).toEqual(sample(emotion, 2.0, true))
  })

  it('Given an oscillating emotion, When sampled at two moments without reduced motion, Then the pose moves', () => {
    expect(sample('working', 1.0)).not.toEqual(sample('working', 1.1))
  })

  it('Given surprised, When motion is reduced, Then the jitter is zero but the wide-eyed pose stays', () => {
    const k = sample('surprised', 1.3, true)
    expect(k.jitterX).toBe(0)
    expect(k.eyeScaleL).toBe(-0.7)
  })

  it('Given sleepy, When motion is reduced, Then the dimming that tells it apart from idle remains', () => {
    expect(sample('sleepy', 1, true).dimFactor).toBeLessThan(sample('idle', 1, true).dimFactor)
  })
})

describe('sampleEmotionKinematics idle motion (FR-086)', () => {
  const motion = (idle: AvatarMotion['idle'], blink = true): AvatarMotion => ({ idle, blink })
  const times = Array.from({ length: 200 }, (_, i) => i * 0.05)
  const peak = (pick: (k: EmotionKinematicTargets) => number, m: AvatarMotion): number =>
    Math.max(...times.map((t) => Math.abs(pick(sampleEmotionKinematics('idle', t, false, m)))))
  // The character is drawn into 83% of the canvas, so a draw-area fraction scales by this to a canvas fraction.
  const DRAW_AREA = 0.83

  it('Given no manifest motion, When sampled, Then it floats and blinks as it always did', () => {
    expect(sampleEmotionKinematics('idle', 1.3, false)).toEqual(sampleEmotionKinematics('idle', 1.3, false, motion('float')))
    expect(sampleEmotionKinematics('idle', 3.3, false).blinkL).toBe(1)
  })

  it('Given float, When sampled over time, Then it bobs about 2% of the canvas side', () => {
    const side = peak((k) => k.bobY, motion('float')) * DRAW_AREA
    expect(side).toBeGreaterThan(0.015)
    expect(side).toBeLessThan(0.025)
  })

  it('Given none, When sampled over time, Then idle has no offset, lean or squash', () => {
    for (const t of times) {
      const k = sampleEmotionKinematics('idle', t, false, motion('none'))
      expect([k.bobY, k.topBendX, k.tilt]).toEqual([0, 0, 0])
      expect([k.squashX, k.squashY]).toEqual([1, 1])
    }
  })

  it('Given sway, When sampled over time, Then it leans both ways by no more than 2 degrees and does not bob', () => {
    expect(peak((k) => k.tilt, motion('sway'))).toBeGreaterThan(0.02)
    expect(peak((k) => k.tilt, motion('sway'))).toBeLessThanOrEqual((2 * Math.PI) / 180)
    expect(times.some((t) => sampleEmotionKinematics('idle', t, false, motion('sway')).tilt < 0)).toBe(true)
    expect(peak((k) => k.bobY, motion('sway'))).toBe(0)
  })

  it('Given breathe, When sampled over time, Then the height pulses a little and nothing else moves', () => {
    const heights = times.map((t) => sampleEmotionKinematics('idle', t, false, motion('breathe')).squashY)
    expect(Math.max(...heights)).toBeGreaterThan(1.01)
    expect(Math.min(...heights)).toBeLessThan(0.99)
    expect(Math.max(...heights)).toBeLessThanOrEqual(1.03)
    expect(peak((k) => k.bobY + k.tilt, motion('breathe'))).toBe(0)
  })

  it('Given blink off, When the blink window passes, Then the lids stay open', () => {
    expect(sampleEmotionKinematics('idle', 3.3, false, motion('float', false)).blinkL).toBe(0)
    expect(sampleEmotionKinematics('idle', 3.3, false, motion('float', false)).blinkR).toBe(0)
    expect(sampleEmotionKinematics('idle', 3.3, false, motion('float', true)).blinkL).toBe(1)
  })

  it.each(['none', 'breathe', 'float', 'sway'] as const)('Given %s and reduced motion, When sampled at two moments, Then the pose is the same and still', (idle) => {
    const a = sampleEmotionKinematics('idle', 0.7, true, motion(idle))
    expect(a).toEqual(sampleEmotionKinematics('idle', 1.4, true, motion(idle)))
    expect([a.bobY, a.tilt, a.topBendX, a.squashY]).toEqual([0, 0, 0, 1])
  })
})
