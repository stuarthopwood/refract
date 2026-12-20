import type { AvatarFrameKey } from '../../../shared/ipc-avatar'

export type CharacterFrame = AvatarFrameKey

// Not eager: a frame is its own chunk, so the 36 PNGs never join the startup chunk (FR-027).
const loaders = import.meta.glob<string>('./assets/*/*.png', { query: '?url', import: 'default' })

const loaderFor = (characterId: string, frame: CharacterFrame): (() => Promise<string>) | undefined => loaders[`./assets/${characterId}/${frame}.png`]

/** The bundled URL of one frame; an id outside the bundle rejects, and the caller falls back to the catalogue's default. */
export function loadCharacterFrameUrl(characterId: string, frame: CharacterFrame): Promise<string> {
  const load = loaderFor(characterId, frame)
  return load ? load() : Promise.reject(new Error(`no bundled frame ${characterId}/${frame}`))
}
