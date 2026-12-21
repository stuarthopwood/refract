// Personal Agent character channels (#2512). `ipc.ts` is at its line cap; the wire shapes follow
// specs/152-personal-agent-character-2512/contracts/avatar-ipc.md.

import type { Result, Unsubscribe } from './ipc'
import type { CharacterSize, Settings } from './model'

export const IPC_AVATAR_REQUESTS = {
  AVATAR_GET_CHARACTERS: 'avatar.getCharacters',
  AVATAR_GET_FRAME: 'avatar.getFrame',
  AVATAR_GET_MANIFEST: 'avatar.getManifest',
  AVATAR_GET_STATE: 'avatar.getState',
  AVATAR_IMPORT_PACK: 'avatar.importPack',
  AVATAR_SHOW_CHARACTERS_FOLDER: 'avatar.showCharactersFolder',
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

export type CharacterSource = 'bundled' | 'user'

/** How an idle character moves; `none` holds still. */
export type AvatarIdleMotion = 'none' | 'breathe' | 'float' | 'sway'

/** A pack's motion block as Rust resolves it: an absent block or field reads as float and blinking. */
export interface AvatarMotion {
  idle: AvatarIdleMotion
  blink: boolean
}

/** The validated manifest Rust hands the renderer. `frames` holds bare file names. */
export interface AvatarManifestView {
  schemaVersion: '1.0.0'
  id: string
  name: string
  shortName: string
  source: CharacterSource
  canvasResolution: 512
  accentHex: string
  chatCrop: { scale: number; focusY: number }
  landmarks: AvatarLandmarks
  motion: AvatarMotion
  frames: Record<AvatarFrameKey, string>
  emotionToFrame: Record<AvatarEmotion, AvatarFrameKey>
}

/** What the picker needs of one character; the full manifest is read only for the stored one. */
export interface AvatarCharacterSummary {
  id: string
  name: string
  shortName: string
  source: CharacterSource
}

/** `IpcError` codes of a refused `avatar.importPack`; the message names the rule, the pack id and Refract's fixed file names only. */
export const CHARACTER_IMPORT_ERROR_CODES = [
  'character-import-invalid',
  'character-import-exists-builtin',
  'character-import-exists-installed',
  'character-import-exists-rejected',
  'character-import-limit',
  'character-import-folder-full',
  'character-import-too-large',
  'character-import-unsupported',
  'character-import-not-a-pack',
  'character-import-unreadable'
] as const
export type CharacterImportErrorCode = (typeof CHARACTER_IMPORT_ERROR_CODES)[number]

export type CharacterImportKind = 'folder' | 'zip'

/** A pack Rust refused; `reason` names a rule, never file contents. `file` is null when the folder itself is at fault. */
export interface RejectedCharacterPack {
  folder: string
  file: string | null
  reason: string
}

/** Bundled characters in catalogue order, then user packs by folder name; `defaultCharacterId` is what an unknown stored id resolves to. */
export interface AvatarCharactersView {
  defaultCharacterId: string
  characters: AvatarCharacterSummary[]
  rejected: RejectedCharacterPack[]
}

export type CharacterPlacement = 'row' | 'footer'
export type CharacterSizePlacement = 'corner' | CharacterPlacement

export interface AvatarSettingsApi {
  setPersonalAgentCharacter(enabled: boolean): Promise<Result<Settings>>
  /** Rejects an id the bundled catalog does not hold with `invalid-argument`. */
  setPersonalAgentCharacterId(id: string): Promise<Result<Settings>>
  /** `row` or `footer` only; the corner has its own switch. Anything else is `invalid-argument`. */
  setPersonalAgentCharacterPlacement(placement: CharacterPlacement, enabled: boolean): Promise<Result<Settings>>
  /** Rejects an unknown placement or size with `invalid-argument`; `xlarge` is accepted for the corner only. */
  setPersonalAgentCharacterSize(placement: CharacterSizePlacement, size: CharacterSize): Promise<Result<Settings>>
}

export interface AvatarApi {
  getManifest(): Promise<Result<AvatarManifestView>>
  /** Every bundled character and valid user pack, plus the packs refused; Rust rescans on each call. */
  getCharacters(): Promise<Result<AvatarCharactersView>>
  /** One frame of a user pack as a PNG data URL. Rejects with `character-not-found` or `character-invalid`. */
  getFrame(characterId: string, frameKey: AvatarFrameKey): Promise<Result<{ dataUrl: string }>>
  /**
   * Opens the OS folder or zip picker in Rust (the renderer names no path) and installs the chosen pack.
   * Resolves `null` when the dialog is cancelled; a refusal carries a `CharacterImportErrorCode`.
   */
  importPack(kind: CharacterImportKind): Promise<Result<AvatarCharacterSummary | null>>
  /** Creates the user characters folder when missing, then opens it; `unsupported` when it cannot. */
  showCharactersFolder(): Promise<Result<null>>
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
