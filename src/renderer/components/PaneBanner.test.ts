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

  it('gives every tone its own icon colour', () => {
    const colours = Object.values(PANE_BANNER_TONES).map((tone) => tone.icon)
    expect(new Set(colours).size).toBe(colours.length)
  })

  it('adds the tint and border only when framed', () => {
    expect(render({ severity: 'info', title: 'T' })).not.toContain('bg-severity-info-bg')
    const framed = render({ severity: 'info', title: 'T', framed: true })
    expect(framed).toContain('bg-severity-info-bg')
    expect(framed).toContain('border-severity-info')
  })

  it('renders the detail and the actions slot', () => {
    const html = render({ title: 'T', detail: 'why', children: createElement('button', null, 'Go') })
    expect(html).toContain('why')
    expect(html).toContain('<button>Go</button>')
  })
})
