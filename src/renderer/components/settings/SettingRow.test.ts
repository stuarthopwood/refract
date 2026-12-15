import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingRow } from './SettingRow'

const render = (nested?: boolean) => renderToStaticMarkup(createElement(SettingRow, { id: 'r', label: 'Size', nested }))

describe('SettingRow nested', () => {
  it('Given a nested row, When rendered, Then it is indented with no top divider and tighter top padding', () => {
    const html = render(true)
    expect(html).toContain('border-t-0')
    expect(html).toContain('pl-6')
    expect(html).toContain('pt-1 pb-4')
    expect(html).not.toContain('py-4')
  })

  it('Given a plain row, When rendered, Then it keeps its full vertical padding and no indent', () => {
    const html = render()
    expect(html).toContain('py-4')
    expect(html).not.toMatch(/pl-6|border-t-0|pt-1/)
  })
})
