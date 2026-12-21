import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadCharacterFrameUrl } from './characterAssets'
import { AVATAR_FRAME_KEYS } from './types'

const getFrame = vi.fn()

beforeEach(() => {
  getFrame.mockReset()
  getFrame.mockResolvedValue({ ok: false, error: { code: 'character-not-found', message: 'no such pack' } })
  vi.stubGlobal('window', { refract: { avatar: { getFrame } } })
})
afterEach(() => vi.unstubAllGlobals())

const MANIFEST = join(__dirname, '../../../../src-tauri/resources/character/manifest.json')
const catalog: { defaultCharacterId: string; characters: { id: string }[] } = JSON.parse(readFileSync(MANIFEST, 'utf8'))

describe('loadCharacterFrameUrl', () => {
  it('Given a catalog character and a frame, When loaded, Then the URL is that character’s own file', async () => {
    expect(await loadCharacterFrameUrl('bot-2', 'working')).toMatch(/\/bot-2\/working\.png/)
  })

  it('Given an id the bundle does not have and no pack by that name, When loaded, Then it rejects, so the caller chooses the fallback from the catalogue', async () => {
    await expect(loadCharacterFrameUrl('no-such-character', 'idle')).rejects.toThrow('character-not-found')
  })

  it('Given an id shaped like an object property, When loaded, Then it rejects instead of resolving a prototype member', async () => {
    await expect(loadCharacterFrameUrl('constructor', 'idle')).rejects.toThrow()
  })

  it('Given every catalog character, When each frame is loaded, Then it resolves to its own file and none falls back', async () => {
    const loads = catalog.characters.flatMap(({ id }) => AVATAR_FRAME_KEYS.map(async (frame) => [id, frame, await loadCharacterFrameUrl(id, frame)] as const))
    for (const [id, frame, url] of await Promise.all(loads)) expect(url).toMatch(new RegExp(`/${id}/${frame}\\.png`))
  })
})

describe('loadCharacterFrameUrl for a user pack', () => {
  it('Given a user pack id, When a frame is loaded, Then it is the data URL avatar.getFrame returns for that id and frame', async () => {
    getFrame.mockResolvedValue({ ok: true, value: { dataUrl: 'data:image/png;base64,AAAA' } })
    expect(await loadCharacterFrameUrl('rivet-9', 'thinking')).toBe('data:image/png;base64,AAAA')
    expect(getFrame).toHaveBeenCalledExactlyOnceWith('rivet-9', 'thinking')
  })

  it('Given the backend rejects the pack, When a frame is loaded, Then the load rejects with the error code and not the message', async () => {
    getFrame.mockResolvedValue({ ok: false, error: { code: 'character-invalid', message: 'idle.png is not a PNG' } })
    const failure = await loadCharacterFrameUrl('rivet-9', 'idle').catch((error: Error) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain('character-invalid')
    expect((failure as Error).message).not.toContain('idle.png is not a PNG')
  })

  it('Given a bundled id, When a frame is loaded, Then the bridge is never asked', async () => {
    await loadCharacterFrameUrl('bot-1', 'idle')
    expect(getFrame).not.toHaveBeenCalled()
  })
})
