// The repo has no jsdom, so each banner renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PANE_BANNER_TONES, PaneBanner, type PaneBannerSeverity } from './PaneBanner'

const render = (props: Parameters<typeof PaneBanner>[0]): string => renderToStaticMarkup(createElement(PaneBanner, props))

describe('PaneBanner tones', () => {
  it.each([
    ['error', 'alert'],
    ['warning', 'alert'],
    ['paused', 'status'],
    ['info', 'status']
  ] as [PaneBannerSeverity, string][])('defaults the %s tone to role %s', (severity, role) => {
    expect(render({ severity, title: 'T' })).toContain(`role="${role}"`)
  })

  it('lets an explicit role win over the tone default', () => {
    expect(render({ severity: 'warning', role: 'region', title: 'T' })).toContain('role="region"')
  })

  it.each([
    ['error', 'text-destructive', 'border-severity-error', 'bg-severity-error-bg'],
    ['warning', 'text-severity-warning', 'border-severity-warning', 'bg-severity-warning-bg'],
    ['paused', 'text-state-paused', 'border-border', 'bg-muted'],
    ['info', 'text-severity-info', 'border-severity-info', 'bg-severity-info-bg']
  ] as [PaneBannerSeverity, string, string, string][])('paints the %s tone with its icon colour, and its tint and border only when framed', (severity, icon, border, tint) => {
    const plain = render({ severity, title: 'T' })
    expect(plain).toContain(icon)
    expect(plain).not.toContain(tint)
    const framed = render({ severity, title: 'T', framed: true })
    expect(framed).toContain(icon)
    expect(framed).toContain(border)
    expect(framed).toContain(tint)
  })

  it('gives every tone its own icon colour', () => {
    const colours = Object.values(PANE_BANNER_TONES).map((tone) => tone.icon)
    expect(new Set(colours).size).toBe(colours.length)
  })

  it('renders the detail and the actions slot', () => {
    const html = render({ title: 'T', detail: 'why', children: createElement('button', null, 'Go') })
    expect(html).toContain('why')
    expect(html).toContain('<button>Go</button>')
  })
})
