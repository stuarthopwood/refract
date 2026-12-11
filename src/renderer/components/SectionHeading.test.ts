import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SectionHeading, sectionHeadingName } from './SectionHeading'

const render = (count?: number): string => renderToStaticMarkup(createElement(SectionHeading, { count, children: 'Projects' }))

describe('SectionHeading count (issue #2784, FR-943)', () => {
  it.each([
    [0, 'Projects, 0'],
    [1, 'Projects, 1'],
    [12, 'Projects, 12']
  ])('names a heading with %i Projects "%s" and keeps it an h2', (count, name) => {
    expect(sectionHeadingName('Projects', count)).toBe(name)
    const html = render(count)
    expect(html).toMatch(/^<h2 /)
    expect(html).toContain(`aria-label="${name}"`)
    expect(html).toContain(`>${count}</span>`)
  })

  it('adds no count or label override when none is given', () => {
    const html = render()
    expect(html).not.toContain('aria-label')
    expect(html).toContain('>Projects</h2>')
  })
})
