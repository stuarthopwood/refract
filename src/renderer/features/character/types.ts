import type { AvatarEmotion, AvatarFrameKey, ReactionEmotion, RestEmotion } from '../../../shared/ipc-avatar'

/** The persistent states Rust derives from the Session; an emotion falls back to one of these. */
export const REST_EMOTIONS: readonly RestEmotion[] = ['idle', 'listening', 'thinking', 'working', 'waiting', 'concerned', 'sleepy']

/** The short-lived reactions that expire back to the rest emotion. */
export const REACTION_EMOTIONS: readonly ReactionEmotion[] = ['happy', 'excited', 'amused', 'smug', 'confused', 'sad', 'surprised']

export const ALL_AVATAR_EMOTIONS: readonly AvatarEmotion[] = [...REST_EMOTIONS, ...REACTION_EMOTIONS]

export const AVATAR_FRAME_KEYS: readonly AvatarFrameKey[] = ['idle', 'working', 'thinking', 'excited', 'surprised', 'concerned']

// `includes` on an array, not `in` on an object, so a wire value such as `constructor` is rejected.
export function isAvatarEmotion(value: unknown): value is AvatarEmotion {
  return typeof value === 'string' && (ALL_AVATAR_EMOTIONS as readonly string[]).includes(value)
}

export function isRestEmotion(value: unknown): value is RestEmotion {
  return typeof value === 'string' && (REST_EMOTIONS as readonly string[]).includes(value)
}

export function isAvatarFrameKey(value: unknown): value is AvatarFrameKey {
  return typeof value === 'string' && (AVATAR_FRAME_KEYS as readonly string[]).includes(value)
}
