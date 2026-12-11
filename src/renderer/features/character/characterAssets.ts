import type { AvatarFrameKey } from '../../../shared/ipc-avatar'

export type CharacterFrame = AvatarFrameKey

export const DEFAULT_CHARACTER_ID = 'bot-1'

// Not eager: a frame is its own chunk, so the 36 PNGs never join the startup chunk (FR-027).
const loaders = import.meta.glob<string>('./assets/*/*.png', { query: '?url', import: 'default' })

const loaderFor = (characterId: string, frame: CharacterFrame): (() => Promise<string>) | undefined => loaders[`./assets/${characterId}/${frame}.png`]

/** The bundled URL of one frame; an id outside the catalog resolves to the default character's frame. */
export function loadCharacterFrameUrl(characterId: string, frame: CharacterFrame): Promise<string> {
  const load = loaderFor(characterId, frame) ?? loaderFor(DEFAULT_CHARACTER_ID, frame)
  return load ? load() : Promise.reject(new Error(`no bundled frame ${DEFAULT_CHARACTER_ID}/${frame}`))
}
