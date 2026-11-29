import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('globals.css', import.meta.url), 'utf8')

describe('card strong edge in forced-colors', () => {
  it('globals_css_keeps_an_outline_rule_for_the_strong_card_edge', () => {
    // The ring is a box-shadow, which forced-colors strips; this outline is the only edge left.
    const match = /@media \(forced-colors: active\)\s*\{[\s\S]*?\[data-slot='card'\]\[data-edge='strong'\]\s*\{([^}]*)\}/.exec(css)
    expect(match, "forced-colors rule for [data-slot='card'][data-edge='strong']").not.toBeNull()
    expect(match?.[1]).toMatch(/outline:\s*1px solid CanvasText/)
  })
})
