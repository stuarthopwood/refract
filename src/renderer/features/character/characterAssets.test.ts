import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadCharacterFrameUrl } from './characterAssets'
import { AVATAR_FRAME_KEYS } from './types'

const MANIFEST = join(__dirname, '../../../../src-tauri/resources/character/manifest.json')
const catalog: { defaultCharacterId: string; characters: { id: string }[] } = JSON.parse(readFileSync(MANIFEST, 'utf8'))

describe('loadCharacterFrameUrl', () => {
  it('Given a catalog character and a frame, When loaded, Then the URL is that character’s own file', async () => {
    expect(await loadCharacterFrameUrl('bot-2', 'working')).toMatch(/\/bot-2\/working\.png/)
  })

  it('Given an unknown id, When loaded, Then the default character’s frame is returned', async () => {
    const fallback = await loadCharacterFrameUrl(catalog.defaultCharacterId, 'idle')
    expect(await loadCharacterFrameUrl('no-such-character', 'idle')).toBe(fallback)
    expect(fallback).toMatch(/\/bot-1\/idle\.png/)
  })

  it('Given an id shaped like an object property, When loaded, Then it falls back instead of failing', async () => {
    expect(await loadCharacterFrameUrl('constructor', 'idle')).toMatch(/\/bot-1\/idle\.png/)
  })

  it('Given every catalog character, When each frame is loaded, Then it resolves to its own file and none falls back', async () => {
    const loads = catalog.characters.flatMap(({ id }) => AVATAR_FRAME_KEYS.map(async (frame) => [id, frame, await loadCharacterFrameUrl(id, frame)] as const))
    for (const [id, frame, url] of await Promise.all(loads)) expect(url).toMatch(new RegExp(`/${id}/${frame}\\.png`))
  })
})
