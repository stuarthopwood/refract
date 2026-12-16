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

describe('Markdown borderless blocks', () => {
  const FENCES = ['```ts', 'const a = 1', '```'].join('\n')
  const MERMAID = ['```mermaid', 'graph TD', '  A-->B', '```'].join('\n')
  const TABLE = ['| Name | Value |', '| --- | --- |', '| a | 1 |', '| b | 2 |'].join('\n')
  const html = (text: string, props: { embedded?: boolean; streaming?: boolean }) =>
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Markdown, { id: 'm1', text, ...props })))
  const blockTokens = (markup: string) => markup.match(/<div[^>]*class="([^"]*not-prose[^"]*)"/)![1]!.split(' ')
  const tokensOf = (markup: string, tag: string) => markup.match(new RegExp(`<${tag}[^>]*class="([^"]*)"`))![1]!.replaceAll('&amp;', '&').split(' ')
  const tableWrapper = (markup: string) => markup.match(/<div[^>]*class="([^"]*)"[^>]*role="region"/)![1]!.split(' ')

  it('gives a fenced code block no border of its own, embedded or not', () => {
    for (const embedded of [false, true]) {
      const tokens = blockTokens(html(FENCES, { embedded }))
      expect(tokens).not.toContain('border')
      expect(tokens).not.toContain('border-border')
    }
  })

  it('fills a fenced code block like the other chat cards, and lighter inside an Ask card', () => {
    expect(blockTokens(html(FENCES, {}))).toContain('bg-chat-card-bg')
    expect(blockTokens(html(FENCES, { embedded: true }))).toContain('bg-surface-3')
  })

  it('gives a mermaid fence the embedded code block too', () => {
    const tokens = blockTokens(html(MERMAID, { embedded: true, streaming: true }))
    expect(tokens).not.toContain('border-border')
    expect(tokens).toContain('bg-surface-3')
    expect(tokens).toContain('forced-colors:border')
  })

  it('draws a table with no outer border, the card fill, and a scroll region for wide content', () => {
    const wrapper = tableWrapper(html(TABLE, {}))
    expect(wrapper).not.toContain('border')
    expect(wrapper).not.toContain('border-border')
    expect(wrapper).toContain('bg-chat-card-bg')
    expect(wrapper).toContain('overflow-x-auto')
    expect(wrapper).toContain('forced-colors:border')
  })

  it('uses the surface-3 fill for a table inside an Ask card', () => {
    const wrapper = tableWrapper(html(TABLE, { embedded: true }))
    expect(wrapper).toContain('bg-surface-3')
    expect(wrapper).not.toContain('bg-chat-card-bg')
  })

  it('separates body rows with faint dividers and puts no border on the cells', () => {
    const markup = html(TABLE, {})
    const table = tokensOf(markup, 'table')
    expect(table).toContain('[&_tbody_tr+tr]:border-t')
    expect(table).toContain('[&_tbody_tr+tr]:border-divider')
    for (const cell of ['th', 'td']) {
      const tokens = tokensOf(markup, cell)
      expect(tokens).not.toContain('border')
      expect(tokens).not.toContain('border-border')
      expect(tokens).not.toContain('border-divider')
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
