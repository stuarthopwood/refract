import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloatingLayer } from './floating-layer'

const render = (props: Parameters<typeof FloatingLayer>[0]): string => renderToStaticMarkup(createElement(FloatingLayer, props))

describe('FloatingLayer edge', () => {
  it('draws the box edge with the control-edge border token that meets 3:1', () => {
    expect(render({})).toContain('border-border')
    expect(render({})).not.toContain('border-divider')
  })

  it('draws no box edge for a bare layer', () => {
    expect(render({ bare: true })).not.toContain('border')
  })
})
