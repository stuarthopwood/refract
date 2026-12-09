import { existsSync, readFileSync } from 'node:fs'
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

  it('Given every catalog character, When each frame is loaded, Then it has its own file on disk and none falls back', async () => {
    expect(catalog.characters).toHaveLength(6)
    for (const { id } of catalog.characters) {
      for (const frame of AVATAR_FRAME_KEYS) {
        expect(existsSync(join(__dirname, 'assets', id, `${frame}.png`)), `${id}/${frame}.png on disk`).toBe(true)
        expect(await loadCharacterFrameUrl(id, frame)).toMatch(new RegExp(`/${id}/${frame}\\.png`))
      }
    }
  })
})
