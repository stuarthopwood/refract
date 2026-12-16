// The repo has no DOM, so the blocks render to a string.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CappedCodeBlock, SectionBlock, type Section } from './ToolSectionBlock'

// The real Markdown renderer is under test; the state barrel it imports needs a browser `window`, so it is stubbed.
vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] })
}))

const render = (element: ReactElement): string => renderToStaticMarkup(createElement(TooltipProvider, null, element))

const JSON_SECTION: Section = { label: 'args', lang: 'json', code: '{ "a": 1 }', defaultView: 'source' }
const TEXT_SECTION: Section = { label: 'output', lang: null, code: '| A | B |\n| - | - |\n| 1 | 2 |', defaultView: 'rendered' }

describe('tool-call dialog blocks', () => {
  it('Given an embedded code section, Then the block keeps the dialog fill with a hairline', () => {
    const html = render(createElement(SectionBlock, { section: JSON_SECTION, embedded: true }))
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })

  it('Given a section that is not embedded, Then the block takes the chat card fill with no hairline', () => {
    const html = render(createElement(SectionBlock, { section: JSON_SECTION }))
    expect(html).toContain('bg-chat-card-bg')
    expect(html).not.toContain('border-divider')
  })

  it('Given an embedded capped block, Then the block has a hairline and no card fill', () => {
    const html = render(createElement(CappedCodeBlock, { code: 'ls', lang: null, embedded: true }))
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })

  it('Given a rendered plain-text section with a table, Then its table block has a hairline and the wrapper has no border', () => {
    const html = render(createElement(SectionBlock, { section: TEXT_SECTION, embedded: true }))
    expect(html).toContain('<table')
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
    expect(html).not.toMatch(/class="[^"]*\bborder-border\b/)
  })

  it('Given a plain-text section on Source, Then its code block has a hairline and no card fill', () => {
    const html = render(createElement(SectionBlock, { section: { ...TEXT_SECTION, defaultView: 'source' }, embedded: true }))
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })
})
