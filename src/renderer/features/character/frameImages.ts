import type { AvatarFrameKey } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from './characterAssets'
import { AVATAR_FRAME_KEYS } from './types'

export type FrameImages = Record<AvatarFrameKey, HTMLImageElement>

const cache = new Map<string, Promise<FrameImages>>()

async function createImages(characterId: string): Promise<FrameImages> {
  const entries = await Promise.all(
    AVATAR_FRAME_KEYS.map(async (key) => {
      const url = await loadCharacterFrameUrl(characterId, key)
      const image = new Image()
      image.decoding = 'async'
      image.src = url
      return [key, image] as const
    })
  )
  return Object.fromEntries(entries) as FrameImages
}

/**
 * One character's six frames as decoding images, created once per character so switching back never refetches.
 * The promise resolves once every URL is set, not once the pixels decode: `whenFramesSettle` covers that.
 * A failed load is not cached, so the next call retries.
 */
export function loadCharacterImages(characterId: string): Promise<FrameImages> {
  const cached = cache.get(characterId)
  if (cached) return cached
  const pending = createImages(characterId)
  cache.set(characterId, pending)
  pending.catch(() => cache.delete(characterId))
  return pending
}

/** Drops cached images for these characters so a rescan that changed a pack loads fresh frames. */
export function forgetUserCharacterImages(characterIds: readonly string[]): void {
  for (const id of characterIds) cache.delete(id)
}

/** The character's images, or the catalogue default's when its own cannot load (logged, never with the error text). */
export async function loadCharacterImagesOrDefault(characterId: string, resolveDefaultId: () => Promise<string>): Promise<FrameImages> {
  try {
    return await loadCharacterImages(characterId)
  } catch (error) {
    const defaultId = await resolveDefaultId()
    if (characterId === defaultId) throw error
    console.warn('[refract] avatar frames failed to load; showing the default character')
    return loadCharacterImages(defaultId)
  }
}

interface Loadable {
  complete: boolean
  addEventListener(type: 'load' | 'error', listener: () => void, options?: { once: boolean }): void
  removeEventListener(type: 'load' | 'error', listener: () => void): void
}

/** Calls `onSettled` once per frame that finishes after this call; frames already complete do not call. Returns the stop. */
export function whenFramesSettle(images: Readonly<Record<AvatarFrameKey, Loadable>>, onSettled: () => void): () => void {
  const stops: Array<() => void> = []
  for (const key of AVATAR_FRAME_KEYS) {
    const image = images[key]
    if (image.complete) continue
    image.addEventListener('load', onSettled, { once: true })
    stops.push(() => image.removeEventListener('load', onSettled))
  }
  return () => {
    for (const stop of stops) stop()
  }
}
