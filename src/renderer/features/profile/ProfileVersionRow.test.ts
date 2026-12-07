// The version row shows "Version X.Y.Z" with a spoken copy hint, and swaps the copy glyph for a check once copied.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProfileVersionRow } from './ProfileVersionRow'

const render = (copied: boolean) => renderToStaticMarkup(createElement(ProfileVersionRow, { version: '0.39.0', copied }))

describe('ProfileVersionRow', () => {
  it('shows_the_version_with_its_label_and_a_spoken_copy_hint', () => {
    const html = render(false)
    expect(html).toContain('Version 0.39.0')
    expect(html).toContain('sr-only')
    expect(html).toContain('copy to clipboard')
  })

  it('swaps_the_copy_glyph_for_a_check_once_copied', () => {
    expect(render(false)).toContain('data-testid="version-copy-icon"')
    expect(render(false)).not.toContain('data-testid="version-copied-icon"')
    expect(render(true)).not.toContain('data-testid="version-copy-icon"')
    expect(render(true)).toContain('data-testid="version-copied-icon"')
  })
})
