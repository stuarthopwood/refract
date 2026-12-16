// The repo has no jsdom: the block is rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useSyntaxTheme: () => 'github-dark' }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { CodeBlock } from './CodeBlock'

function render(embedded: boolean): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CodeBlock, { code: 'const a = 1', lang: 'ts', embedded })))
}

function outerTokens(embedded: boolean): string[] {
  return render(embedded).match(/<div[^>]*class="([^"]*not-prose[^"]*)"/)![1]!.split(' ')
}

describe('CodeBlock borderless card', () => {
  it.each([false, true])('draws no outer border of its own (embedded=%s)', (embedded) => {
    const tokens = outerTokens(embedded)
    expect(tokens).not.toContain('border')
    expect(tokens).not.toContain('border-border')
  })

  it('shares the chat card fill outside an Ask card', () => {
    const tokens = outerTokens(false)
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it('takes the lighter surface-3 step inside an Ask card so it stays visible', () => {
    const tokens = outerTokens(true)
    expect(tokens).toContain('bg-surface-3')
    expect(tokens).not.toContain('bg-chat-card-bg')
  })

  it.each([false, true])('keeps a visible edge in forced colours, where the fill is dropped (embedded=%s)', (embedded) => {
    expect(outerTokens(embedded)).toContain('forced-colors:border')
  })

  it.each([false, true])('has no rule under the header and no separate header fill (embedded=%s)', (embedded) => {
    const html = render(embedded)
    const header = html.match(/<div class="([^"]*)"><span class="truncate[^"]*">text<\/span>/)![1]!.split(' ')
    expect(header).not.toContain('border-b')
    expect(header).not.toContain('bg-code-block')
  })

  it('paints the language label with the secondary accent', () => {
    const label = render(false).match(/<span class="([^"]*)">text<\/span>/)![1]!.split(' ')
    expect(label).toContain('text-accent-secondary')
    expect(label).not.toContain('text-muted-foreground')
  })
})
