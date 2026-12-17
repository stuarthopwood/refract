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
import { LockedBlockCard } from './LockedBlockCard'

describe('LockedBlockCard', () => {
  it('keeps the earlier embedded look for a locked mermaid block, outside the chat surfaces', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(LockedBlockCard, { kind: 'mermaid', text: 'graph TD; A-->B', onEdit: () => undefined })))
    const tokens = html.match(/<img[^>]*class="([^"]*)"/)![1]!.split(' ').sort()
    expect(tokens).toEqual(['bg-chat-card-bg', 'forced-colors:border', 'max-w-full', 'p-2', 'rounded-lg'])
  })
})
