// The repo has no jsdom, so the stack's wiring is checked on its source; the ordering logic is tested on `collectBanners`.
import { describe, expect, it } from 'vitest'
import source from './ComposerAboveStack.tsx?raw'

describe('ComposerAboveStack', () => {
  it('mounts the banner slot exactly once', () => {
    expect(source.match(/<ComposerBannerSlot\b/g)).toHaveLength(1)
  })

  it('mounts no todo panel, so no focus target sits between the transcript and the composer', () => {
    expect(source).not.toMatch(/Todo/)
    expect(source.match(/<QueuedPanel\b/g)).toHaveLength(1)
  })
})
