import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AvatarFrameKey } from '../../../shared/ipc-avatar'
import { loadCharacterFrameUrl } from './characterAssets'
import { forgetUserCharacterImages, loadCharacterImages, loadCharacterImagesOrDefault, whenFramesSettle } from './frameImages'
import { AVATAR_FRAME_KEYS } from './types'

vi.mock('./characterAssets', () => ({ loadCharacterFrameUrl: vi.fn() }))

const loadUrl = vi.mocked(loadCharacterFrameUrl)

type Handler = () => void

/** An image whose completion the test controls; like the DOM, a `once` listener leaves after its first call. */
class FakeFrame {
  readonly listeners = new Map<Handler, boolean>()
  constructor(public complete: boolean) {}
  addEventListener(_type: 'load' | 'error', listener: Handler, options?: { once?: boolean }): void {
    this.listeners.set(listener, options?.once === true)
  }
  removeEventListener(_type: 'load' | 'error', listener: Handler): void {
    this.listeners.delete(listener)
  }
  finish(): void {
    this.complete = true
    for (const [listener, once] of [...this.listeners]) {
      if (once) this.listeners.delete(listener)
      listener()
    }
  }
}

const frames = (complete: boolean) => Object.fromEntries(AVATAR_FRAME_KEYS.map((key) => [key, new FakeFrame(complete)])) as Record<AvatarFrameKey, FakeFrame>

describe('whenFramesSettle', () => {
  it('Given every frame already complete, When watching, Then nothing is called back', () => {
    const onSettled = vi.fn()
    const images = frames(true)
    whenFramesSettle(images, onSettled)
    expect(onSettled).not.toHaveBeenCalled()
    expect(Object.values(images).every((image) => image.listeners.size === 0)).toBe(true)
  })

  it('Given a frame still loading, When it loads, Then the callback runs once and only for that frame', () => {
    const onSettled = vi.fn()
    const images = frames(true)
    images.working.complete = false
    whenFramesSettle(images, onSettled)
    images.working.finish()
    images.working.finish()
    expect(onSettled).toHaveBeenCalledTimes(1)
  })

  it('Given every frame loading, When each loads, Then the callback runs once per frame', () => {
    const onSettled = vi.fn()
    const images = frames(false)
    whenFramesSettle(images, onSettled)
    for (const image of Object.values(images)) image.finish()
    expect(onSettled).toHaveBeenCalledTimes(AVATAR_FRAME_KEYS.length)
  })

  it('Given the watch is stopped, When a frame loads afterwards, Then nothing is called back and no listener remains', () => {
    const onSettled = vi.fn()
    const images = frames(false)
    const stop = whenFramesSettle(images, onSettled)
    stop()
    expect(Object.values(images).every((image) => image.listeners.size === 0)).toBe(true)
    images.idle.finish()
    expect(onSettled).not.toHaveBeenCalled()
  })
})

describe('loadCharacterImages', () => {
  class FakeImage {
    decoding = ''
    src = ''
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    loadUrl.mockReset()
  })

  it('Given a character, When its images load, Then each frame image has that frame’s URL and decodes async', async () => {
    vi.stubGlobal('Image', FakeImage)
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    const images = await loadCharacterImages('bot-2')
    for (const key of AVATAR_FRAME_KEYS) {
      expect(images[key].src).toBe(`/bot-2/${key}.png`)
      expect(images[key].decoding).toBe('async')
    }
  })

  it('Given a character already loaded, When asked again, Then the same images return without another fetch', async () => {
    vi.stubGlobal('Image', FakeImage)
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    const first = await loadCharacterImages('bot-3')
    const calls = loadUrl.mock.calls.length
    expect(await loadCharacterImages('bot-3')).toBe(first)
    expect(loadUrl).toHaveBeenCalledTimes(calls)
  })

  it('Given a load that failed, When asked again, Then it retries instead of caching the failure', async () => {
    vi.stubGlobal('Image', FakeImage)
    loadUrl.mockRejectedValueOnce(new Error('chunk failed'))
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    await expect(loadCharacterImages('bot-4')).rejects.toThrow('chunk failed')
    expect((await loadCharacterImages('bot-4')).idle.src).toBe('/bot-4/idle.png')
  })
})

describe('forgetUserCharacterImages', () => {
  class FakeImage {
    decoding = ''
    src = ''
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    loadUrl.mockReset()
  })

  it('Given a loaded user pack, When it is forgotten, Then the next load fetches fresh frames and returns new images', async () => {
    vi.stubGlobal('Image', FakeImage)
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    const first = await loadCharacterImages('rivet-1')
    forgetUserCharacterImages(['rivet-1'])
    const second = await loadCharacterImages('rivet-1')
    expect(second).not.toBe(first)
    expect(loadUrl).toHaveBeenCalledTimes(AVATAR_FRAME_KEYS.length * 2)
  })

  it('Given a loaded pack that is not named, When others are forgotten, Then its cached images stay', async () => {
    vi.stubGlobal('Image', FakeImage)
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    const kept = await loadCharacterImages('rivet-2')
    forgetUserCharacterImages(['rivet-3'])
    expect(await loadCharacterImages('rivet-2')).toBe(kept)
  })
})

describe('loadCharacterImagesOrDefault', () => {
  class FakeImage {
    decoding = ''
    src = ''
  }

  const defaultId = vi.fn(() => Promise.resolve('bot-1'))

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    loadUrl.mockReset()
    defaultId.mockClear()
  })

  it('Given the default character’s frames also fail, When loaded, Then it rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    loadUrl.mockRejectedValue(new Error('offline'))
    await expect(loadCharacterImagesOrDefault('bot-6', defaultId)).rejects.toThrow()
  })

  it('Given a character whose frames fail to load, When loaded, Then the catalogue default’s images return and the failure is logged without the error text', async () => {
    vi.stubGlobal('Image', FakeImage)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    loadUrl.mockImplementation((id, frame) => (id === 'bot-5' ? Promise.reject(new Error('SECRET chunk failed')) : Promise.resolve(`/${id}/${frame}.png`)))
    defaultId.mockResolvedValueOnce('bot-3')
    const images = await loadCharacterImagesOrDefault('bot-5', defaultId)
    expect(images.idle.src).toBe('/bot-3/idle.png')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET')
  })

  it('Given the failing character is the default, When loaded, Then it rejects instead of retrying itself', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    loadUrl.mockRejectedValue(new Error('offline'))
    await expect(loadCharacterImagesOrDefault('bot-8', () => Promise.resolve('bot-8'))).rejects.toThrow()
    expect(loadUrl.mock.calls.length).toBeLessThanOrEqual(AVATAR_FRAME_KEYS.length)
  })

  it('Given a character that loads, When loaded, Then it is its own images, nothing is logged and the default is never asked for', async () => {
    vi.stubGlobal('Image', FakeImage)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    loadUrl.mockImplementation((id, frame) => Promise.resolve(`/${id}/${frame}.png`))
    expect((await loadCharacterImagesOrDefault('bot-7', defaultId)).idle.src).toBe('/bot-7/idle.png')
    expect(warn).not.toHaveBeenCalled()
    expect(defaultId).not.toHaveBeenCalled()
  })
})
