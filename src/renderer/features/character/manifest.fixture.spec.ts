import type { AvatarLandmarks, AvatarManifestView } from '../../../shared/ipc-avatar'
import { EMOTION_TO_FRAME_KEY } from './presets'

/** bot-1's landmarks as the bundled manifest carries them; tests draw with these. */
export const BOT_1_LANDMARKS: AvatarLandmarks = {
  leftEyeUV: [0.434, 0.582],
  rightEyeUV: [0.654, 0.584],
  eyeRadiusUV: [0.046, 0.024],
  mouthUV: [0.549, 0.525],
  mouthRadiusUV: [0.034, 0.012],
  lidColorLinear: [0.22, 0.24, 0.28]
}

/** A manifest as Rust sends it, for tests. */
export function validManifest(over: Partial<AvatarManifestView> = {}): AvatarManifestView {
  return {
    schemaVersion: '1.0.0',
    source: 'bundled',
    id: 'bot-1',
    name: 'Bolt',
    shortName: 'Bolt',
    canvasResolution: 512,
    accentHex: '#59cfc0',
    chatCrop: { scale: 1.32, focusY: 0.49 },
    landmarks: BOT_1_LANDMARKS,
    motion: { idle: 'float', blink: true },
    frames: { idle: 'idle.png', working: 'working.png', thinking: 'thinking.png', excited: 'excited.png', surprised: 'surprised.png', concerned: 'concerned.png' },
    emotionToFrame: EMOTION_TO_FRAME_KEY,
    ...over
  }
}
