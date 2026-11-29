import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'
import { TransientCue } from './TransientCue'

const render = (show: boolean): string => renderToStaticMarkup(createElement(TransientCue, { show, children: 'Draft cleared. Undo (Ctrl+Z)' }))

describe('TransientCue', () => {
  test('Given show, Then the text is visible but hidden from assistive tech', () => {
    const html = render(true)
    expect(html).toContain('Draft cleared. Undo (Ctrl+Z)')
    expect(html).toContain('aria-hidden="true"')
  })

  test('Given not show, Then nothing renders', () => {
    expect(render(false)).toBe('')
  })
})
