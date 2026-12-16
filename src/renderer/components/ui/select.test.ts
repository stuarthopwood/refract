import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { Select as SelectPrimitive } from 'radix-ui'
import { describe, expect, test } from 'vitest'
import { hasClassToken } from './classToken'
import { SELECT_CONTENT_CLASS, SELECT_ITEM_CLASS, SELECT_TRIGGER_CLASS, SelectItem } from './select'

describe('SELECT_TRIGGER_CLASS', () => {
  test.each([
    'aria-disabled:cursor-not-allowed',
    'aria-disabled:opacity-50',
    'aria-disabled:hover:bg-transparent',
    'dark:aria-disabled:hover:bg-transparent'
  ])('Given a trigger that is aria-disabled, Then it carries %s so every dropdown looks inert without being disabled', (token) => {
    expect(SELECT_TRIGGER_CLASS.split(' ')).toContain(token)
  })
})

describe('select panel (#2229)', () => {
  test('Given the panel, Then it paints the menu surface and never the popover fill', () => {
    expect(hasClassToken(SELECT_CONTENT_CLASS, 'bg-menu-surface')).toBe(true)
    expect(hasClassToken(SELECT_CONTENT_CLASS, 'bg-popover')).toBe(false)
  })

  test('Given a focused row, Then it fills with the hover wash, not the accent', () => {
    expect(hasClassToken(SELECT_ITEM_CLASS, 'focus:bg-menu-hover')).toBe(true)
    expect(hasClassToken(SELECT_ITEM_CLASS, 'focus:bg-accent')).toBe(false)
    expect(hasClassToken(SELECT_ITEM_CLASS, 'focus:text-accent-foreground')).toBe(false)
  })

  test('Given forced colours, Then a focused row gets the Highlight outline the menu rows use', () => {
    expect(hasClassToken(SELECT_ITEM_CLASS, 'forced-colors:focus:outline-(length:--focus-ring-width)')).toBe(true)
    expect(hasClassToken(SELECT_ITEM_CLASS, 'forced-colors:focus:outline-[color:Highlight]')).toBe(true)
  })
})

describe('SelectItem description', () => {
  function collect(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
    if (Array.isArray(node)) node.forEach((child) => collect(child, found))
    else if (isValidElement(node)) {
      found.push(node)
      collect((node.props as { children?: ReactNode }).children, found)
    }
    return found
  }
  const textOf = (element: ReactElement) => (element.props as { children: ReactNode }).children

  test('Given a description, Then it renders as a muted span beside the item text and never inside it', () => {
    const elements = collect(SelectItem({ value: 'a', description: 'Firm', children: 'Kore' }))
    const itemText = elements.find((element) => element.type === SelectPrimitive.ItemText)
    expect(itemText && textOf(itemText)).toBe('Kore')
    const description = elements.find((element) => (element.props as { 'data-slot'?: string })['data-slot'] === 'select-item-description')
    expect(description && textOf(description)).toBe('Firm')
    expect((description?.props as { className: string }).className).toContain('text-muted-foreground')
    expect(collect(textOf(itemText!))).not.toContain(description)
  })

  test('Given no description, Then no description span renders', () => {
    const elements = collect(SelectItem({ value: 'a', children: 'Kore' }))
    expect(elements.some((element) => (element.props as { 'data-slot'?: string })['data-slot'] === 'select-item-description')).toBe(false)
  })
})
