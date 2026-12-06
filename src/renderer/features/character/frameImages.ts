import type { AvatarFrameKey } from '../../../shared/ipc-avatar'
import { AVATAR_FRAME_URLS } from './frames'
import { AVATAR_FRAME_KEYS } from './types'

type FrameImages = Record<AvatarFrameKey, HTMLImageElement>

let cached: FrameImages | undefined

/** The six frames as decoding images, created once for the app so a frame change never waits on a fetch. */
export function loadFrameImages(): FrameImages {
  if (cached) return cached
  const images = {} as FrameImages
  for (const key of AVATAR_FRAME_KEYS) {
    const image = new Image()
    image.decoding = 'async'
    image.src = AVATAR_FRAME_URLS[key]
    images[key] = image
  }
  cached = images
  return images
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
