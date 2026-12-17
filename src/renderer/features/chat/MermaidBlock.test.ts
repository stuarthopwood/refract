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

function imgTokens(props: { chat?: boolean; embedded?: boolean }): string[] {
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MermaidBlock, { code: 'graph TD; A-->B', streaming: false, ...props })))
  return html.match(/<img[^>]*class="([^"]*)"/)![1]!.split(' ')
}

describe('MermaidBlock surfaces', () => {
  it('keeps the outline on the shared fill when no surface is chosen', () => {
    const tokens = imgTokens({})
    expect(tokens).toEqual(expect.arrayContaining(['border', 'border-border', 'bg-chat-card-bg', 'rounded-lg', 'p-2']))
  })

  it('draws no border on the shared chat card fill with chat', () => {
    const tokens = imgTokens({ chat: true })
    expect(tokens).not.toContain('border')
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).toContain('forced-colors:border')
  })

  it('keeps the host fill and takes a divider hairline with chat inside a card', () => {
    const tokens = imgTokens({ chat: true, embedded: true })
    expect(tokens).toContain('border')
    expect(tokens).toContain('border-divider')
    expect(tokens).toContain('bg-transparent')
    expect(tokens).toContain('forced-colors:border')
    expect(tokens).not.toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it('keeps the earlier chat-fill, no-border look when embedded without chat', () => {
    expect(imgTokens({ embedded: true }).sort()).toEqual(['bg-chat-card-bg', 'forced-colors:border', 'max-w-full', 'p-2', 'rounded-lg'])
  })

  it.each([{}, { chat: true }, { embedded: true }, { chat: true, embedded: true }])('shares the block radius (%o)', (props) => {
    expect(imgTokens(props)).toContain('rounded-lg')
  })
})
