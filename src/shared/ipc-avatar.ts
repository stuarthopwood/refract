// Personal Agent character channels (#2512). `ipc.ts` is at its line cap; the wire shapes follow
// specs/152-personal-agent-character-2512/contracts/avatar-ipc.md.

import type { Result, Unsubscribe } from './ipc'

export const IPC_AVATAR_REQUESTS = {
  AVATAR_GET_MANIFEST: 'avatar.getManifest',
  AVATAR_GET_STATE: 'avatar.getState',
  AVATAR_USER_ACTIVE: 'avatar.userActive'
} as const

export const IPC_AVATAR_EVENTS = {
  AVATAR_STATE: 'avatar:state'
} as const

export type RestEmotion = 'idle' | 'listening' | 'thinking' | 'working' | 'waiting' | 'concerned' | 'sleepy'
export type ReactionEmotion = 'happy' | 'excited' | 'amused' | 'smug' | 'confused' | 'sad' | 'surprised'
export type AvatarEmotion = RestEmotion | ReactionEmotion
export type AvatarFrameKey = 'idle' | 'working' | 'thinking' | 'excited' | 'surprised' | 'concerned'

/** UV coordinates in [0, 1] with the origin at the bottom-left, as in the kit's manifest. */
export interface AvatarLandmarks {
  leftEyeUV: readonly [number, number]
  rightEyeUV: readonly [number, number]
  eyeRadiusUV: readonly [number, number]
  mouthUV: readonly [number, number]
  mouthRadiusUV: readonly [number, number]
  lidColorLinear: readonly [number, number, number]
}

/** One emotion snapshot for a Personal Agent Session. `seq` is monotonic per `agentId`. */
export interface AvatarStateEvent {
  agentId: string
  emotion: AvatarEmotion
  restEmotion: RestEmotion
  frameKey: AvatarFrameKey
  ttlMs?: number
  seq: number
  reason?: string
}

/** The validated manifest Rust hands the renderer. `frames` holds bare file names. */
export interface AvatarManifestView {
  schemaVersion: '1.0.0'
  id: string
  name: string
  shortName: string
  canvasResolution: 512
  accentHex: string
  chatCrop: { scale: number; focusY: number }
  landmarks: AvatarLandmarks
  frames: Record<AvatarFrameKey, string>
  emotionToFrame: Record<AvatarEmotion, AvatarFrameKey>
}

export interface AvatarApi {
  getManifest(): Promise<Result<AvatarManifestView>>
  /** The last snapshot, or `null` for a Project Session or an unknown id. */
  getState(sessionId: string): Promise<Result<AvatarStateEvent | null>>
  /** Reports only that the composer became active or inactive, never its text. */
  userActive(sessionId: string, active: boolean): Promise<Result<null>>
  onState(handler: (event: AvatarStateEvent) => void): Unsubscribe
}

declare module './ipc' {
  interface RefractApi {
    avatar: AvatarApi
  }
}
