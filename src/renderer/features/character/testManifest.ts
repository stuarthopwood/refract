import type { AvatarManifestView } from '../../../shared/ipc-avatar'
import { EMOTION_TO_FRAME_KEY, SKIPPY_CHAT_CROP, SKIPPY_HYBRID_LANDMARKS } from './presets'

/** A manifest as Rust sends it, for tests. */
export function validManifest(): AvatarManifestView {
  return {
    schemaVersion: '1.0.0',
    id: 'skippy',
    name: 'Skippy',
    shortName: 'Skippy',
    canvasResolution: 512,
    accentHex: '#7fd1ff',
    chatCrop: SKIPPY_CHAT_CROP,
    landmarks: SKIPPY_HYBRID_LANDMARKS,
    frames: { idle: 'idle.png', working: 'working.png', thinking: 'thinking.png', excited: 'excited.png', surprised: 'surprised.png', concerned: 'concerned.png' },
    emotionToFrame: EMOTION_TO_FRAME_KEY
  }
}
