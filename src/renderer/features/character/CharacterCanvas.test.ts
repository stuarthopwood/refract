// No jsdom: the canvas renders to a string; its effects are collected and run after the render, with the
// frame loader, default-id lookup, loop gate and renderer mocked so the load wiring can be observed.
import { createElement } from 'react'
import type * as ReactModule from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CharacterCanvas, characterLabel, framesForPick } from './CharacterCanvas'
import type { FrameImages } from './frameImages'
import { BOT_1_LANDMARKS } from './manifest.fixture.spec'
import { ALL_AVATAR_EMOTIONS } from './types'
import type { AvatarEmotion } from '../../../shared/ipc-avatar'

type Effect = () => void | (() => void)

const mocks = vi.hoisted(() => ({
  effects: [] as Effect[],
  loadOrDefault: vi.fn(),
  whenFramesSettle: vi.fn(),
  fetchDefaultCharacterId: vi.fn()
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  useEffect: (effect: Effect) => void mocks.effects.push(effect)
}))
vi.mock('./frameImages', () => ({ loadCharacterImagesOrDefault: mocks.loadOrDefault, whenFramesSettle: mocks.whenFramesSettle }))
vi.mock('./defaultCharacterId', () => ({ fetchDefaultCharacterId: mocks.fetchDefaultCharacterId }))
vi.mock('./useCharacterLoopGate', () => ({ useCharacterLoopGate: () => ({ mode: 'animated', animate: false }) }))

const cleanups: (() => void)[] = []
const avatar = { getCharacters: vi.fn() }

const props = (characterId: string, emotion: AvatarEmotion = 'idle') =>
  ({ characterId, emotion, frameKey: 'idle', idleFrameKey: 'idle', landmarks: BOT_1_LANDMARKS, accentHex: '#59cfc0', paneFocused: true, sizePx: 128 }) as const

const render = (emotion: AvatarEmotion): string => renderToStaticMarkup(createElement(CharacterCanvas, props('bot-1', emotion)))

/** Renders, then runs the effects the render queued, as a mount would. */
function mount(characterId: string): void {
  renderToStaticMarkup(createElement(CharacterCanvas, props(characterId)))
  for (const effect of mocks.effects.splice(0)) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('CharacterCanvas loading', () => {
  const images = { frames: {} } as unknown as FrameImages
  beforeEach(() => {
    mocks.effects.length = 0
    mocks.loadOrDefault.mockReset().mockResolvedValue(images)
    mocks.whenFramesSettle.mockReset().mockReturnValue(vi.fn())
    mocks.fetchDefaultCharacterId.mockReset()
    vi.stubGlobal('window', { refract: { avatar } })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) })
  })
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    vi.unstubAllGlobals()
  })

  it('Given a picked character, When the canvas mounts, Then its frames load through loadCharacterImagesOrDefault with that id', () => {
    mount('girl-1')
    expect(mocks.loadOrDefault).toHaveBeenCalledExactlyOnceWith('girl-1', expect.any(Function))
  })

  it('Given the picked character cannot be loaded, When the fallback runs, Then it asks the catalogue for its default id', () => {
    mocks.fetchDefaultCharacterId.mockResolvedValue('bot-1')
    mount('girl-1')
    const resolveDefault = mocks.loadOrDefault.mock.calls[0]![1] as () => Promise<string>
    void resolveDefault()
    expect(mocks.fetchDefaultCharacterId).toHaveBeenCalledExactlyOnceWith(avatar)
  })

  it('Given the frames load, When they arrive, Then the canvas redraws as they settle', async () => {
    mount('girl-1')
    await settle()
    expect(mocks.whenFramesSettle).toHaveBeenCalledExactlyOnceWith(images, expect.any(Function))
  })

  it('Given a swap before the first frames arrive, When they arrive late, Then they are ignored', async () => {
    mount('girl-1')
    for (const cleanup of cleanups.splice(0)) cleanup()
    await settle()
    expect(mocks.whenFramesSettle).not.toHaveBeenCalled()
  })
})

describe('framesForPick', () => {
  const imagesA = { frames: { a: 1 } } as unknown as FrameImages
  const imagesB = { frames: { b: 1 } } as unknown as FrameImages

  it('Given character A loaded and B picked, When the frames are chosen, Then the renderer gets nothing', () => {
    expect(framesForPick({ characterId: 'girl-1', images: imagesA }, 'bot-1')).toBeNull()
  })

  it("Given character B loaded and B picked, When the frames are chosen, Then they are B's images", () => {
    expect(framesForPick({ characterId: 'bot-1', images: imagesB }, 'bot-1')).toBe(imagesB)
  })

  it('Given nothing loaded, When the frames are chosen, Then the renderer gets nothing', () => {
    expect(framesForPick(null, 'bot-1')).toBeNull()
  })
})

describe('CharacterCanvas', () => {
  it.each(ALL_AVATAR_EMOTIONS.map((emotion) => [emotion]))('Given the %s emotion, When rendered, Then it is an image named with that emotion', (emotion) => {
    const html = render(emotion)
    expect(html).toContain('role="img"')
    expect(html).toContain(`aria-label="Personal Agent character, ${emotion}"`)
  })

  it('Given two emotions, When rendered, Then only the name differs, so a change updates it in place', () => {
    expect(render('idle').replace('idle', 'X')).toBe(render('sad').replace('sad', 'X'))
  })

  it('Given any emotion, When rendered, Then no live region announces the changes', () => {
    for (const emotion of ALL_AVATAR_EMOTIONS) expect(render(emotion)).not.toContain('aria-live')
  })

  it('Given an emotion, When named, Then the label carries it', () => {
    expect(characterLabel('concerned')).toBe('Personal Agent character, concerned')
  })

  it.each([64, 128, 256])('Given a %i px placement, When rendered, Then the canvas takes that CSS size', (sizePx) => {
    const html = renderToStaticMarkup(
      createElement(CharacterCanvas, { characterId: 'bot-1', emotion: 'idle', frameKey: 'idle', idleFrameKey: 'idle', landmarks: BOT_1_LANDMARKS, accentHex: '#59cfc0', paneFocused: true, sizePx })
    )
    expect(html).toContain(`width:${sizePx}px;height:${sizePx}px`)
  })
})
