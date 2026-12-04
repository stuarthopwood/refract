// The danger tone is the red fill an overdue Checklist rail count uses (FR-655); the others keep their fills.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CountBadge } from './count-badge'

describe('CountBadge tone', () => {
  it('danger_fills_with_the_destructive_pair_the_contrast_gate_checks', () => {
    const html = renderToStaticMarkup(createElement(CountBadge, { value: 2, tone: 'danger' }))
    expect(html).toContain('bg-destructive')
    expect(html).toContain('text-destructive-foreground')
    expect(html).not.toContain('bg-muted')
  })

  it('neutral_stays_the_default_and_over_nine_reads_9_plus', () => {
    const html = renderToStaticMarkup(createElement(CountBadge, { value: 12 }))
    expect(html).toContain('bg-muted')
    expect(html).toContain('>9+<')
  })
})
