// The repo has no jsdom: the component holds no hooks, so it is called as a function (its handlers inspected) or rendered to a string.
import { isValidElement, createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { hasClassToken } from '@/components/ui/classToken'
import { ListboxOption, type ListboxOptionProps } from './listbox-option'

// The component now calls `useId`, which needs a render; the handler tests call it as a plain function.
vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useId: () => 'generated' }))

type RowProps = { onMouseDown(event: { preventDefault(): void }): void; onClick?: () => void; onMouseMove?: () => void; className: string }

function rowProps(props: Partial<ListboxOptionProps> = {}): RowProps {
  const element = ListboxOption({ active: false, children: 'row', ...props })
  if (!isValidElement(element)) throw new Error('ListboxOption did not render an element')
  return (element as ReactElement<RowProps>).props
}

describe('ListboxOption', () => {
  test('Given a row, Then its attributes render as id, role, aria-selected, data-active', () => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: true, selected: false, children: 'row' }))
    expect(html).toMatch(/^<div id="a" role="option" aria-selected="false" data-active="true"/)
  })

  test('Given a press, Then mousedown never moves focus off the filter input or composer', () => {
    const preventDefault = vi.fn()
    rowProps().onMouseDown({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  test('Given a click, Then it selects; the press alone does not', () => {
    const onSelect = vi.fn()
    const props = rowProps({ onSelect })
    props.onMouseDown({ preventDefault: () => undefined })
    expect(onSelect).not.toHaveBeenCalled()
    props.onClick?.()
    expect(onSelect).toHaveBeenCalledOnce()
  })

  test('Given a disabled row, Then neither a click nor pointer movement does anything', () => {
    const props = rowProps({ disabled: true, onSelect: vi.fn(), onActivate: vi.fn() })
    expect(props.onClick).toBeUndefined()
    expect(props.onMouseMove).toBeUndefined()
    expect(renderToStaticMarkup(createElement(ListboxOption, { active: false, disabled: true, children: 'row' }))).toContain('aria-disabled="true"')
  })

  test('Given the pointer moves over the active row, Then it is not re-activated on every move', () => {
    expect(rowProps({ active: true, onActivate: vi.fn() }).onMouseMove).toBeUndefined()
    const onActivate = vi.fn()
    rowProps({ active: false, onActivate }).onMouseMove?.()
    expect(onActivate).toHaveBeenCalledOnce()
  })

  test('Given the active row, Then it gets the fill and the inset bar, and an idle row neither', () => {
    expect(hasClassToken(rowProps({ active: true }).className, 'bg-composer-control-open-bg')).toBe(true)
    expect(hasClassToken(rowProps({ active: true }).className, 'shadow-[inset_2px_0_0_0_var(--color-active-indicator)]')).toBe(true)
    expect(hasClassToken(rowProps({ active: false }).className, 'bg-composer-control-open-bg')).toBe(false)
  })

  test('Given a selected mark, Then radio draws a ring before the content and check a tick only when selected', () => {
    const radio = renderToStaticMarkup(createElement(ListboxOption, { active: false, selected: true, selectedMark: 'radio', children: 'row' }))
    expect(radio).toContain('data-state="checked"')
    const unchecked = renderToStaticMarkup(createElement(ListboxOption, { active: false, selected: false, selectedMark: 'check', children: 'row' }))
    expect(unchecked).not.toContain('<svg')
    const checked = renderToStaticMarkup(createElement(ListboxOption, { active: false, selected: true, selectedMark: 'check', children: 'row' }))
    expect(checked).toContain('<svg')
  })

  test('Given a description, Then it is a clamped second line, the row title and its accessible description', () => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: false, description: 'Start a goal', children: '/goal' }))
    expect(html).toContain('title="Start a goal"')
    expect(html).toContain('aria-describedby="a-description"')
    expect(html).toMatch(/<span id="a-description" class="line-clamp-2[^"]*">Start a goal<\/span>/)
    expect(html).not.toContain('truncate')
  })

  test('Given a title override, Then it wins over the description for the row title only', () => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: false, description: 'Send now', descriptionTitle: 'Run /x now', children: 'Run /x' }))
    expect(html).toContain('title="Run /x now"')
    expect(html).toContain('>Send now</span>')
  })

  test('Given no description, Then the row has no title or described-by', () => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: false, children: 'row' }))
    expect(html).not.toContain('title=')
    expect(html).not.toContain('aria-describedby')
  })

  test.each(['', '   '])('Given a blank description %j, Then it is absent: no span, title or described-by', (description) => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: false, description, children: 'row' }))
    expect(html).not.toContain('a-description')
    expect(html).not.toContain('title=')
    expect(html).not.toContain('aria-describedby')
    expect(html).not.toContain('line-clamp-2')
  })

  test('Given a description and no id, Then a generated id still links the row to it', () => {
    const html = renderToStaticMarkup(createElement(ListboxOption, { active: false, description: 'Why', children: 'row' }))
    expect(html).toContain('aria-describedby="generated-description"')
    expect(html).toContain('<span id="generated-description"')
  })

  test('Given the active row, Then the description inherits the active foreground, and an idle row keeps the muted one', () => {
    const active = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: true, description: 'Why', children: 'row' }))
    expect(active).toMatch(/<span id="a-description" class="[^"]*text-current opacity-80/)
    expect(active).not.toContain('text-muted-foreground')
    const idle = renderToStaticMarkup(createElement(ListboxOption, { id: 'a', active: false, description: 'Why', children: 'row' }))
    expect(idle).toContain('text-muted-foreground')
    expect(idle).not.toContain('opacity-80')
  })
})
