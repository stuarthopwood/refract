// The repo has no jsdom: the block is rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({ useSyntaxTheme: () => 'github-dark' }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { CodeBlock } from './CodeBlock'

function render(embedded: boolean): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CodeBlock, { code: 'const a = 1', lang: 'ts', chat: true, embedded })))
}

function outerTokens(embedded: boolean): string[] {
  return render(embedded).match(/<div[^>]*class="([^"]*not-prose[^"]*)"/)![1]!.split(' ')
}

describe('CodeBlock chat card', () => {
  it('draws no outer border outside a card, on the shared chat card fill', () => {
    const tokens = outerTokens(false)
    expect(tokens).not.toContain('border')
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).toContain('forced-colors:border')
  })

  it('keeps the host fill and takes a divider hairline inside a card', () => {
    const tokens = outerTokens(true)
    expect(tokens).toContain('border')
    expect(tokens).toContain('border-divider')
    expect(tokens).not.toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it.each([false, true])('shares one radius with the other blocks (embedded=%s)', (embedded) => {
    expect(outerTokens(embedded)).toContain('rounded-lg')
  })

  it.each([false, true])('has no rule under the header and no separate header fill (embedded=%s)', (embedded) => {
    const html = render(embedded)
    const header = html.match(/<div class="([^"]*)"><span class="truncate[^"]*">text<\/span>/)![1]!.split(' ')
    expect(header).not.toContain('border-b')
    expect(header).not.toContain('bg-code-block')
    expect(header).toContain('pl-4')
  })

  it('rules the line-number gutter with the divider, not the control edge', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CodeBlock, { code: 'a\nb', lang: 'ts', lineNumbers: true, chat: true })))
    const gutter = html.match(/<pre[^>]*class="([^"]*border-r[^"]*)"/)![1]!.split(' ')
    expect(gutter).toContain('border-divider')
    expect(gutter).not.toContain('border-border')
  })

  it('paints the language label with the secondary accent', () => {
    const label = render(false).match(/<span class="([^"]*)">text<\/span>/)![1]!.split(' ')
    expect(label).toContain('text-accent-secondary')
    expect(label).not.toContain('text-muted-foreground')
  })
})
