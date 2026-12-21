import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CHARACTER_TILE_WELL_CLASS, CharacterTileWell } from './character-tile-well'

describe('CharacterTileWell', () => {
  it('Given a picture, When rendered, Then it sits in a square, centred, muted well', () => {
    const markup = renderToStaticMarkup(createElement(CharacterTileWell, null, createElement('img', { alt: '' })))
    expect(markup).toMatch(/^<span class="[^"]*\bflex\b[^"]*\bitems-center\b[^"]*\bjustify-center\b[^"]*\bbg-muted\b[^"]*\baspect-square\b[^"]*\bw-14\b[^"]*"><img/)
  })

  it('Given a caller class, When rendered, Then it is added to the well, not swapped for it', () => {
    const markup = renderToStaticMarkup(createElement(CharacterTileWell, { className: 'opacity-50' }))
    expect(markup).toContain(CHARACTER_TILE_WELL_CLASS)
    expect(markup).toContain('opacity-50')
  })
})
