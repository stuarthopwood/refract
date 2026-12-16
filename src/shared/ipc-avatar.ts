// Personal Agent character channels (#2512). `ipc.ts` is at its line cap; the wire shapes follow
// specs/152-personal-agent-character-2512/contracts/avatar-ipc.md.

import type { Result, Unsubscribe } from './ipc'
import type { CharacterSize, Settings } from './model'

export const IPC_AVATAR_REQUESTS = {
  AVATAR_GET_CHARACTERS: 'avatar.getCharacters',
  AVATAR_GET_MANIFEST: 'avatar.getManifest',
  AVATAR_GET_STATE: 'avatar.getState',
  AVATAR_USER_ACTIVE: 'avatar.userActive',
  SETTINGS_SET_PERSONAL_AGENT_CHARACTER: 'settings.setPersonalAgentCharacter',
  SETTINGS_SET_PERSONAL_AGENT_CHARACTER_ID: 'settings.setPersonalAgentCharacterId',
  SETTINGS_SET_PERSONAL_AGENT_CHARACTER_PLACEMENT: 'settings.setPersonalAgentCharacterPlacement',
  SETTINGS_SET_PERSONAL_AGENT_CHARACTER_SIZE: 'settings.setPersonalAgentCharacterSize'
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

/** The bundled catalog in picker order; `defaultCharacterId` is what an unknown stored id resolves to. */
export interface AvatarCharactersView {
  defaultCharacterId: string
  characters: AvatarManifestView[]
}

export type CharacterPlacement = 'row' | 'footer'
export type CharacterSizePlacement = 'corner' | CharacterPlacement

export interface AvatarSettingsApi {
  setPersonalAgentCharacter(enabled: boolean): Promise<Result<Settings>>
  /** Rejects an id the bundled catalog does not hold with `invalid-argument`. */
  setPersonalAgentCharacterId(id: string): Promise<Result<Settings>>
  /** `row` or `footer` only; the corner has its own switch. Anything else is `invalid-argument`. */
  setPersonalAgentCharacterPlacement(placement: CharacterPlacement, enabled: boolean): Promise<Result<Settings>>
  /** Rejects an unknown placement or size with `invalid-argument`. */
  setPersonalAgentCharacterSize(placement: CharacterSizePlacement, size: CharacterSize): Promise<Result<Settings>>
}

export interface AvatarApi {
  getManifest(): Promise<Result<AvatarManifestView>>
  /** Every bundled character, for the Settings picker. */
  getCharacters(): Promise<Result<AvatarCharactersView>>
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
