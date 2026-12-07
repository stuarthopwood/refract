import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CircleDashedIcon } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { MergeCardColumn } from './MergeCardColumn'
import type { ColumnSummary } from './merge-card-columns'

const SUMMARY: ColumnSummary = {
  id: 'checks',
  title: 'Checks',
  state: 'Failing',
  count: '2 of 4 passing',
  icon: CircleDashedIcon,
  colorClass: 'text-severity-error',
  expandable: true
}

function render(summary: ColumnSummary, defaultOpen?: boolean): string {
  return renderToStaticMarkup(createElement(MergeCardColumn, { summary, defaultOpen, children: createElement('p', null, 'the full list') }))
}

describe('MergeCardColumn', () => {
  it('should render the summary line with the state word and the count', () => {
    const html = render(SUMMARY)
    expect(html).toContain('Checks')
    expect(html).toContain('Failing')
    expect(html).toContain('2 of 4 passing')
  })

  it('should start collapsed with aria-expanded false and the list not mounted', () => {
    const html = render(SUMMARY)
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('the full list')
  })

  it('should mount the list and set aria-expanded true when open', () => {
    const html = render(SUMMARY, true)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('the full list')
  })

  it('should expose the toggle as a native button so Enter and Space operate it', () => {
    expect(render(SUMMARY)).toMatch(/<button[^>]*aria-expanded/)
  })

  it('should show a column with nothing to list as plain text, not a control', () => {
    const html = render({ ...SUMMARY, state: 'None', count: '', expandable: false }, true)
    expect(html).not.toContain('<button')
    expect(html).not.toContain('the full list')
    expect(html).toContain('None')
  })
})
