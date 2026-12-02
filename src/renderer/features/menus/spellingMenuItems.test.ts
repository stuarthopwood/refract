import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { spellingItems, spellingNoneItem, spellingPendingItem } from './spellingMenuItems'

// The real items need a mounted Radix menu; the row shape is what this suite pins, so they become plain elements.
vi.mock('@/components/ui/context-menu', () => ({
  ContextMenuItem: ({ children, disabled }: { children: React.ReactNode; disabled?: boolean }) =>
    createElement('div', { role: 'menuitem', 'aria-disabled': disabled ? 'true' : undefined }, children),
  ContextMenuSeparator: () => createElement('hr', { role: 'separator' })
}))

const render = (node: React.ReactNode): string => renderToStaticMarkup(createElement('div', null, node))
const rows = (html: string): string[] => html.match(/role="(?:menuitem|separator)"/g) ?? []

describe('spelling menu rows (#71)', () => {
  it('shows a disabled "Checking spelling…" row and a separator while the checker answers', () => {
    const html = render(spellingPendingItem())
    expect(html).toContain('Checking spelling…')
    expect(html).toContain('aria-disabled="true"')
    expect(rows(html)).toHaveLength(2)
  })

  it('shows a disabled "No spelling suggestions" row and a separator for a correctly spelt word', () => {
    const html = render(spellingNoneItem())
    expect(html).toContain('No spelling suggestions')
    expect(html).toContain('aria-disabled="true"')
    expect(rows(html)).toHaveLength(2)
  })

  it('takes the same space as the pending row, so Cut/Copy/Paste do not shift when the answer lands', () => {
    // Mutation: return null for a correct word again, collapsing the group by one row.
    const none = render(spellingItems({ misspelt: false, suggestions: [], word: 'hello', onReplace: () => undefined, onAdd: () => undefined }))
    expect(rows(none)).toEqual(rows(render(spellingPendingItem())))
    expect(none).toContain('No spelling suggestions')
  })

  it('lists suggestions and Add to dictionary for a misspelt word', () => {
    const html = render(spellingItems({ misspelt: true, suggestions: ['hello'], word: 'helo', onReplace: () => undefined, onAdd: () => undefined }))
    expect(html).toContain('hello')
    expect(html).toContain('Add “helo” to dictionary')
    expect(html).not.toContain('No spelling suggestions')
  })
})
