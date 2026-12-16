// The repo has no jsdom: the Markdown is rendered to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { normaliseFencesForSend } from '@/lib/codeSnippetFence'
import { Markdown } from './Markdown'

// The state barrel the renderer imports needs a browser `window`, so it is stubbed.
vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useThemeKey: () => 'light',
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] })
}))

const TEXT = 'A claim.[^1]\n\n[^1]: The note.'

function render(props: { streaming?: boolean; inert?: boolean }) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text: TEXT, ...props })))
}

describe('Markdown footnotes', () => {
  it('links the reference and the backref when the text is live', () => {
    const html = render({})
    expect(html).toMatch(/<a[^>]*data-footnote-ref[^>]*href="#/)
    expect(html).toMatch(/<a[^>]*data-footnote-backref/)
  })

  it.each([
    ['streaming', { streaming: true }],
    ['inside a control', { inert: true }]
  ])('renders the reference and the backref as plain text while %s, so no anchor can take focus', (_name, props) => {
    const html = render(props)
    expect(html).not.toContain('<a')
    expect(html).not.toMatch(/\sdata-footnote-(ref|backref)=/)
    expect(html).toContain('The note.')
  })
})

describe('Markdown chat blocks', () => {
  const FENCES = ['```ts', 'const a = 1', '```'].join('\n')
  const MERMAID = ['```mermaid', 'graph TD', '  A-->B', '```'].join('\n')
  const TABLE = ['| Name | Value |', '| --- | --- |', '| a | 1 |', '| b | 2 |'].join('\n')
  const html = (text: string, props: { chat?: boolean; embedded?: boolean; streaming?: boolean }) =>
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text, ...props })))
  const blockTokens = (markup: string) => markup.match(/<div[^>]*class="([^"]*not-prose[^"]*)"/)![1]!.split(' ')
  const tokensOf = (markup: string, tag: string) => markup.match(new RegExp(`<${tag}[^>]*class="([^"]*)"`))![1]!.replaceAll('&amp;', '&').split(' ')
  const tableWrapper = (markup: string) => markup.match(/<div[^>]*class="([^"]*)"[^>]*role="region"/)![1]!.split(' ')

  it('gives a transcript code block no border, and a chat-embedded one a divider hairline in the host fill', () => {
    const free = blockTokens(html(FENCES, { chat: true }))
    expect(free).not.toContain('border')
    expect(free).toContain('bg-chat-card-bg')
    expect(free).toContain('forced-colors:border')
    const embedded = blockTokens(html(FENCES, { chat: true, embedded: true }))
    expect(embedded).toContain('border')
    expect(embedded).toContain('border-divider')
    expect(embedded).toContain('bg-transparent')
    expect(embedded).toContain('forced-colors:border')
    expect(embedded).not.toContain('bg-surface-3')
    expect(embedded).not.toContain('bg-chat-card-bg')
  })

  it('gives a chat-embedded mermaid fence the divider hairline, not a fill', () => {
    const tokens = blockTokens(html(MERMAID, { chat: true, embedded: true, streaming: true }))
    expect(tokens).toContain('border-divider')
    expect(tokens).toContain('bg-transparent')
    expect(tokens).not.toContain('border-border')
    expect(tokens).not.toContain('bg-surface-3')
  })

  it('draws a table with no outer border, the card fill, and a scroll region for wide content', () => {
    const wrapper = tableWrapper(html(TABLE, { chat: true }))
    expect(wrapper).not.toContain('border')
    expect(wrapper).toContain('bg-chat-card-bg')
    expect(wrapper).toContain('overflow-x-auto')
    expect(wrapper).toContain('forced-colors:border')
  })

  it('gives a table inside a chat card the divider hairline and no fill of its own', () => {
    const wrapper = tableWrapper(html(TABLE, { chat: true, embedded: true }))
    expect(wrapper).toContain('border')
    expect(wrapper).toContain('border-divider')
    expect(wrapper).toContain('bg-transparent')
    expect(wrapper).not.toContain('bg-surface-3')
    expect(wrapper).not.toContain('bg-chat-card-bg')
  })

  it('separates body rows with faint dividers and puts no border on the cells or the header', () => {
    const markup = html(TABLE, { chat: true })
    const table = tokensOf(markup, 'table')
    expect(table).toContain('[&_tbody_tr+tr]:border-t')
    expect(table).toContain('[&_tbody_tr+tr]:border-divider')
    for (const cell of ['th', 'td']) {
      const tokens = tokensOf(markup, cell)
      expect(tokens.filter((token) => token.startsWith('border'))).toEqual([])
    }
  })

  it('keeps the cell borders of a GitHub-style table, used by issue, pull request and file previews', () => {
    const markup = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text: TABLE, githubStyle: true })))
    for (const cell of ['th', 'td']) {
      expect(tokensOf(markup, cell)).toEqual(expect.arrayContaining(['border', 'border-divider']))
    }
  })
})

// #525: the bubble renders a sent one-line block through the shared CodeBlock, like a typed canonical fence.
// Shiki loads asynchronously, so the server render shows the pre-highlight "text" header for any tag.
describe('Markdown normalised one-line fences', () => {
  const html = (text: string) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text })))

  it('renders a normalised one-line block exactly like the canonical three-part fence', () => {
    const sent = normaliseFencesForSend('```TS const a = 1```')
    expect(sent).toBe('```ts\nconst a = 1\n```')
    expect(html(sent)).toBe(html('```ts\nconst a = 1\n```'))
    expect(html(sent)).toContain('const a = 1')
  })

  it('renders a no-language block with the "text" header and its code', () => {
    const markup = html(normaliseFencesForSend('```hello world```'))
    expect(markup).toContain('aria-label="text code block"')
    expect(markup).toContain('hello world')
    expect(markup).not.toContain('```')
  })
})
