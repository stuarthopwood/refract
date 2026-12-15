import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CharacterCanvas, characterLabel } from './CharacterCanvas'
import { BOT_1_LANDMARKS } from './manifest.fixture.spec'
import { ALL_AVATAR_EMOTIONS } from './types'
import type { AvatarEmotion } from '../../../shared/ipc-avatar'

const render = (emotion: AvatarEmotion): string =>
  renderToStaticMarkup(
    createElement(CharacterCanvas, { characterId: 'bot-1', emotion, frameKey: 'idle', idleFrameKey: 'idle', landmarks: BOT_1_LANDMARKS, accentHex: '#59cfc0', paneFocused: true, sizePx: 128 })
  )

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
