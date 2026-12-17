// Blocks keep the outlined look unless a chat surface opts in; chat card hosts take the borderless fill or the hairline.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useThemeKey: () => 'light',
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] })
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { Markdown } from './Markdown'
import { StageContextBrief } from './StageContextBrief'
import { CodeBlock } from './CodeBlock'

const FENCE = ['```ts', 'const a = 1', '```'].join('\n')
const TABLE = ['| Name | Value |', '| --- | --- |', '| a | 1 |'].join('\n')

const html = (text: string, props: { chat?: boolean; githubStyle?: boolean; embedded?: boolean }) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text, ...props })))
const classesOf = (markup: string, pattern: RegExp) => markup.match(pattern)![1]!.split(' ')
const outer = (markup: string) => classesOf(markup, /<div[^>]*class="([^"]*not-prose[^"]*)"/)

describe('default (framed) code block', () => {
  it.each([
    ['no props', {}],
    ['githubStyle', { githubStyle: true }]
  ])('keeps the outline and the code-block fills with %s', (_name, props) => {
    const markup = html(FENCE, props)
    const tokens = outer(markup)
    expect(tokens).toContain('border')
    expect(tokens).toContain('border-border')
    expect(tokens).not.toContain('bg-chat-card-bg')
    const header = classesOf(markup, /<div class="([^"]*)"><span class="truncate[^"]*">text<\/span>/)
    expect(header).toEqual(expect.arrayContaining(['bg-code-block', 'px-2', 'border-b', 'border-border']))
    expect(classesOf(markup, /<span class="([^"]*)">text<\/span>/)).toContain('text-md-code-label')
    expect(classesOf(markup, /<pre[^>]*class="([^"]*)"/)).toContain('bg-code-block')
  })

  it('rules the line-number gutter with the control edge on the code-block fill', () => {
    const markup = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(CodeBlock, { code: 'a\nb', lang: 'ts', lineNumbers: true }))
    )
    const gutter = classesOf(markup, /<pre[^>]*class="([^"]*border-r[^"]*)"/)
    expect(gutter).toEqual(expect.arrayContaining(['border-border', 'bg-code-block']))
  })
})

describe('default (framed) table', () => {
  it('outlines the scroll region and every cell, with a shaded header', () => {
    const markup = html(TABLE, {})
    const wrapper = classesOf(markup, /<div[^>]*class="([^"]*)"[^>]*role="region"/)
    expect(wrapper).toEqual(expect.arrayContaining(['rounded-md', 'border', 'border-border']))
    expect(wrapper).not.toContain('bg-chat-card-bg')
    expect(classesOf(markup, /<th[^>]*class="([^"]*)"/)).toEqual(expect.arrayContaining(['border', 'border-border', 'bg-surface-subtle']))
    expect(classesOf(markup, /<td[^>]*class="([^"]*)"/)).toEqual(expect.arrayContaining(['border', 'border-border']))
  })

  it('goes borderless on the chat card fill with chat', () => {
    const markup = html(TABLE, { chat: true })
    expect(classesOf(markup, /<div[^>]*class="([^"]*)"[^>]*role="region"/)).toEqual(expect.arrayContaining(['bg-chat-card-bg']))
    expect(classesOf(markup, /<th[^>]*class="([^"]*)"/)).not.toContain('border')
    expect(classesOf(markup, /<td[^>]*class="([^"]*)"/)).not.toContain('border')
  })
})

describe('chat code block', () => {
  it('is borderless on the chat card fill', () => {
    const tokens = outer(html(FENCE, { chat: true }))
    expect(tokens).toContain('bg-chat-card-bg')
    expect(tokens).not.toContain('border')
    expect(tokens).not.toContain('border-border')
  })

  it('takes the divider hairline when chat and embedded', () => {
    const tokens = outer(html(FENCE, { chat: true, embedded: true }))
    expect(tokens).toContain('border')
    expect(tokens).toContain('border-divider')
    expect(tokens).toContain('bg-transparent')
    expect(tokens).not.toContain('bg-chat-card-bg')
  })

  it('keeps the earlier no-outer-border look when embedded without chat', () => {
    const markup = html(FENCE, { embedded: true })
    const tokens = outer(markup)
    expect(tokens).toContain('forced-colors:border')
    expect(tokens).not.toContain('border')
    expect(tokens).not.toContain('border-divider')
    expect(classesOf(markup, /<pre[^>]*class="([^"]*)"/)).toContain('bg-code-block')
  })

  it('leaves a table outlined when embedded without chat', () => {
    const wrapper = classesOf(html(TABLE, { embedded: true }), /<div[^>]*class="([^"]*)"[^>]*role="region"/)
    expect(wrapper).toEqual(expect.arrayContaining(['border', 'border-border']))
  })
})

describe('card host blocks', () => {
  it('takes the divider hairline for a stage context brief inside the subagents card', () => {
    const markup = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(StageContextBrief, { id: 'c1', context: FENCE })))
    const tokens = outer(markup)
    expect(tokens).toContain('border-divider')
    expect(tokens).toContain('bg-transparent')
    expect(tokens).not.toContain('bg-chat-card-bg')
  })
})
