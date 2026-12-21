import type { AvatarFrameKey } from '../../../shared/ipc-avatar'

export type CharacterFrame = AvatarFrameKey

// Not eager: a frame is its own chunk, so the 36 PNGs never join the startup chunk (FR-027).
const loaders = import.meta.glob<string>('./assets/*/*.png', { query: '?url', import: 'default' })

const loaderFor = (characterId: string, frame: CharacterFrame): (() => Promise<string>) | undefined => loaders[`./assets/${characterId}/${frame}.png`]

/**
 * The URL of one frame: the bundled asset, else the user pack's data URL from the backend. A failure rejects with only the
 * backend's error code, so a pack's rejection text never reaches a log.
 */
export async function loadCharacterFrameUrl(characterId: string, frame: CharacterFrame): Promise<string> {
  const load = loaderFor(characterId, frame)
  if (load) return load()
  const result = await window.refract.avatar.getFrame(characterId, frame)
  if (!result.ok) throw new Error(result.error.code)
  return result.value.dataUrl
}
