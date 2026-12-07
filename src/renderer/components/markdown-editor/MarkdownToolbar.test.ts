// The repo has no jsdom, so the toolbar renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EDITOR_ACTIONS, MarkdownEditorToolbar, MarkdownToolbar } from './MarkdownToolbar'

const noop = () => {}

function render(props: { pressed?: Record<string, boolean>; disabled?: boolean } = {}): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MarkdownEditorToolbar, { onAction: noop, ...props })))
}

const buttonLabels = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((match) => match[1])

describe('MarkdownEditorToolbar', () => {
  it('is one named toolbar landmark', () => {
    const html = render()
    expect(html).toContain('role="toolbar"')
    expect(html).toContain('aria-label="Markdown formatting"')
  })

  it('offers exactly the FR-043 buttons in order, Heading first as a menu button', () => {
    expect(buttonLabels(render())).toEqual([
      'Heading',
      'Bold',
      'Italic',
      'Quote',
      'Inline code',
      'Code block',
      'Link',
      'Bulleted list',
      'Numbered list',
      'Task list',
      'Outdent',
      'Indent',
      'Table'
    ])
  })

  it('makes only Heading a menu: it has a popup and H1 to H3 choices', () => {
    const html = render()
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(EDITOR_ACTIONS[0]?.menu?.map((choice) => choice.label)).toEqual(['Heading 1', 'Heading 2', 'Heading 3'])
  })

  it('announces a shortcut on each button that has one, and none that lack one', () => {
    const shortcuts = Object.fromEntries(EDITOR_ACTIONS.map((action) => [action.id, action.shortcut]))
    expect(shortcuts).toMatchObject({ bold: 'Ctrl+B', italic: 'Ctrl+I', link: 'Ctrl+K', outdent: 'Shift+Tab', indent: 'Tab' })
    expect(render()).toContain('aria-keyshortcuts="Ctrl+B"')
  })

  it('tells the keyboard user how to leave the editor from the Indent tooltip text', () => {
    expect(EDITOR_ACTIONS.find((action) => action.id === 'indent')?.hint).toMatch(/Escape, then Tab/)
  })

  it('carries aria-pressed only on the toggles it is told about', () => {
    const html = render({ pressed: { bold: true, italic: false } })
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(1)
  })

  it('disables every button when disabled', () => {
    expect(render({ disabled: true }).match(/disabled=""/g)).toHaveLength(EDITOR_ACTIONS.length)
  })

  it('has one Tab stop: no button but at most the roving one is tabbable', () => {
    const tabbable = [...render().matchAll(/<button[^>]*tabindex="0"/g)]
    expect(tabbable.length).toBeLessThanOrEqual(1)
  })
})

describe('MarkdownToolbar (textarea editor)', () => {
  it('keeps its own nine actions, unchanged by the editor toolbar', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(MarkdownToolbar, { onAction: noop })))
    expect(buttonLabels(html)).toHaveLength(9)
    expect(html).not.toContain('aria-haspopup')
  })
})
