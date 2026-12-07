import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloatingLayer } from './floating-layer'

const render = (props: Parameters<typeof FloatingLayer>[0]): string => renderToStaticMarkup(createElement(FloatingLayer, props))

describe('FloatingLayer edge', () => {
  it('keeps the default border unless the divider edge is asked for', () => {
    expect(render({})).toContain('border-border')
    expect(render({ edge: 'divider' })).toContain('border-divider')
    expect(render({ edge: 'divider' })).not.toContain('border-border')
  })

  it('draws no box edge for a bare layer', () => {
    expect(render({ bare: true, edge: 'divider' })).not.toContain('border')
  })
})
