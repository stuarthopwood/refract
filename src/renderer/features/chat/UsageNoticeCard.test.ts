// The repo has no DOM, so the card renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UsageReport } from '../../../shared/usageOutput'
import { UsageNoticeCard } from './UsageNoticeCard'

describe('UsageNoticeCard', () => {
  it('is a borderless card, so it reads from its fill alone', () => {
    const report: UsageReport = { age: '2m', groups: [] }
    const html = renderToStaticMarkup(createElement(UsageNoticeCard, { report }))
    const root = html.slice(0, html.indexOf('>') + 1)
    expect(root).toContain('data-edge="none"')
    expect(root).toContain('bg-card')
    expect(root).not.toContain('bg-chat-card-bg')
    expect(root).not.toContain('ring-elevated-edge')
    expect(html).toContain('Usage (2m ago)')
  })
})
