// The repo has no jsdom, so the stack's wiring is asserted on its source. (The old `.test.tsx` never matched vitest's include.)
import { describe, expect, it } from 'vitest'
import source from './ComposerAboveStack.tsx?raw'

describe('ComposerAboveStack', () => {
  it('no longer mounts the background-agents banner above the composer', () => {
    expect(source).not.toContain('BackgroundAgentsBanner')
  })

  it('has a single banner mount point, the last child, directly above the composer', () => {
    expect(source.match(/<ComposerBannerSlot\b/g)).toHaveLength(1)
    const jsx = source.slice(source.indexOf('return (')).replace(/\s+/g, ' ').trimEnd()
    expect(jsx.endsWith('<ComposerBannerSlot entries={entries} /> </> ) }')).toBe(true)
  })

  it.each(['<PaneBanner', '<Alert', '<StatusBanner', '<RetryLine', '<AgentStoppedBar', '<LongConversationBanner'])(
    'does not mount %s itself',
    (tag) => {
      expect(source).not.toContain(tag)
    }
  )

  it('always calls every banner hook', () => {
    for (const hook of ['useLongConversationBanners', 'useRetryBanner', 'useAgentStoppedBanner', 'usePauseBanner']) {
      expect(source).toContain(`= ${hook}(sessionId`)
    }
  })
})
