// The repo has no jsdom, so the stack's wiring is checked on its source; the ordering logic is tested on `collectBanners`.
import { describe, expect, it } from 'vitest'
import source from './ComposerAboveStack.tsx?raw'

describe('ComposerAboveStack', () => {
  it('mounts the banner slot exactly once, as the last child above the composer', () => {
    expect(source.match(/<ComposerBannerSlot\b/g)).toHaveLength(1)
    const jsx = source.slice(source.indexOf('return (')).replace(/\s+/g, ' ').trimEnd()
    expect(jsx.endsWith('<ComposerBannerSlot sessionId={sessionId} entries={entries} /> </> ) }')).toBe(true)
  })
})
