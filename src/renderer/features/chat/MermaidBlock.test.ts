// The repo has no jsdom and effects do not run in a string render, so useState is stubbed to hand
// the block an already-rendered diagram (state slots: showSource, result, error).
import type * as ReactNs from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ calls: 0 }))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNs>()
  const result = { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', diagramType: 'flowchart-v2', title: null, desc: null }
  return {
    ...actual,
    useState: (init: unknown) => {
      const slot = hoisted.calls++
      return [slot === 1 ? result : init, () => undefined]
    }
  }
})
vi.mock('@/state', () => ({ useSyntaxTheme: () => 'github-dark', useThemeKey: () => 'light', notify: () => undefined }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { MermaidBlock } from './MermaidBlock'

function imgTokens(embedded: boolean): string[] {
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MermaidBlock, { code: 'graph TD; A-->B', streaming: false, embedded })))
  return html.match(/<img[^>]*class="([^"]*)"/)![1]!.split(' ')
}

describe('MermaidBlock borderless card', () => {
  beforeEach(() => {
    hoisted.calls = 0
  })

  it.each([false, true])('draws no outer border of its own (embedded=%s)', (embedded) => {
    const tokens = imgTokens(embedded)
    expect(tokens).not.toContain('border')
    expect(tokens).not.toContain('border-border')
  })

  it('shares the chat card fill outside an Ask card', () => {
    const tokens = imgTokens(false)
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it('takes the lighter surface-3 step inside an Ask card', () => {
    const tokens = imgTokens(true)
    expect(tokens).toContain('bg-surface-3')
    expect(tokens).not.toContain('bg-chat-card-bg')
  })

  it.each([false, true])('keeps a visible edge in forced colours (embedded=%s)', (embedded) => {
    expect(imgTokens(embedded)).toContain('forced-colors:border')
  })
})
