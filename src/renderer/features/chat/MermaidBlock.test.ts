// The repo has no jsdom and effects do not run in a string render, so the state whose initial value
// is `null` (the rendered diagram) is stubbed to hold an already-rendered result.
import type * as ReactNs from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNs>()
  const result = { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', diagramType: 'flowchart-v2', title: null, desc: null }
  return {
    ...actual,
    useState: (init: unknown) => [init === null ? result : init, () => undefined]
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
  it('draws no border outside a card, on the shared chat card fill', () => {
    const tokens = imgTokens(false)
    expect(tokens).not.toContain('border')
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).toContain('forced-colors:border')
  })

  it('keeps the host fill and takes a divider hairline inside a card', () => {
    const tokens = imgTokens(true)
    expect(tokens).toContain('border')
    expect(tokens).toContain('border-divider')
    expect(tokens).not.toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it.each([false, true])('shares the block radius (embedded=%s)', (embedded) => {
    expect(imgTokens(embedded)).toContain('rounded-lg')
  })
})
