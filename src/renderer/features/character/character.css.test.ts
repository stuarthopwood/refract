import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./character.css', import.meta.url), 'utf8')

/** The `@container (width >= N)` and `(width < N)` thresholds a size's rules use, in rem. */
function thresholds(size: string): { gutter: number[]; hide: number[] } {
  const gutter: number[] = []
  const hide: number[] = []
  for (const block of css.matchAll(/@container \(width (>=|<) ([\d.]+)rem\) \{([\s\S]*?)\r?\n\}/g)) {
    const [, op, rem, body] = block
    if (!body.includes(`data-character-size='${size}'`)) continue
    ;(op === '>=' ? gutter : hide).push(Number(rem))
  }
  return { gutter, hide }
}

describe('character.css container thresholds', () => {
  it.each([
    ['small', 40],
    ['medium', 40],
    ['large', 42],
    ['xlarge', 50]
  ])('Given the %s corner, When the pane is narrower than %i rem, Then the character is hidden rather than reserving a gutter', (size, rem) => {
    const { gutter, hide } = thresholds(size)
    expect(hide).toEqual([rem])
    expect(gutter).toEqual([rem])
  })

  it('Given a window shorter than 40 rem, When the Extra large corner is set, Then it is hidden and reserves no gutter', () => {
    expect(css).toMatch(/@media \(height < 40rem\) \{\s*\.character-corner\[data-character-size='xlarge'\] \{\s*display: none;/)
    expect(css).toMatch(/@media \(height >= 40rem\) \{\s*:has\(> \.character-corner\[data-character-size='xlarge'\]\)[^{]*\{\s*padding-inline-end: 25\.5rem;/)
  })
})
