// No jsdom: the hover state is driven through a `useState` slot store while the component runs as a plain function, and the
// real Radix tooltip is rendered to a string (the delegating mock below) to check the trigger's markup.
import type * as React from 'react'
import { Children, createElement, isValidElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  const state = { active: false, slots: [] as { value: unknown }[], cursor: 0 }
  return {
    state,
    useState: <S>(initial: S) => {
      const index = state.cursor++
      state.slots[index] ??= { value: initial }
      const cell = state.slots[index]!
      return [cell.value as S, (next: S) => void (cell.value = next)] as const
    }
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof React>()
  return { ...actual, useState: (initial: unknown) => (stand.state.active ? stand.useState(initial) : actual.useState(initial)) }
})

import { TooltipProvider } from '@/components/ui/tooltip'
import { HoverFocusTooltip } from './HoverFocusTooltip'

const TEXT = 'Runs in the background (async task)'

interface RootProps {
  open: boolean
  onOpenChange(open: boolean): void
  children: ReactElement[]
}

/** The tooltip as the developer sees it: one pass of the component against the persisted hover state. */
function mount(focused: boolean) {
  stand.state.active = true
  const pass = (nextFocused: boolean) => {
    stand.state.cursor = 0
    return HoverFocusTooltip({ tooltip: TEXT, focused: nextFocused, className: 'flex', children: 'glyph' }) as ReactElement<RootProps>
  }
  let tree = pass(focused)
  return {
    get open() {
      return tree.props.open
    },
    hover(open: boolean) {
      tree.props.onOpenChange(open)
      tree = pass(focused)
    },
    focus(next: boolean) {
      focused = next
      tree = pass(focused)
    },
    escape() {
      const content = Children.toArray(tree.props.children).filter(isValidElement)[1] as ReactElement<{ onEscapeKeyDown(): void }>
      content.props.onEscapeKeyDown()
      tree = pass(focused)
    }
  }
}

beforeEach(() => {
  stand.state.active = false
  stand.state.slots.length = 0
})

describe('HoverFocusTooltip open state', () => {
  it('starts closed when nothing hovers it and its button has no keyboard focus', () => {
    expect(mount(false).open).toBe(false)
  })
  it('opens while the glyph is hovered and closes when the pointer leaves', () => {
    const tooltip = mount(false)
    tooltip.hover(true)
    expect(tooltip.open).toBe(true)
    tooltip.hover(false)
    expect(tooltip.open).toBe(false)
  })

  it('opens while its button has keyboard focus, with no hover', () => {
    const tooltip = mount(true)
    expect(tooltip.open).toBe(true)
    tooltip.focus(false)
    expect(tooltip.open).toBe(false)
  })

  it('stays open under keyboard focus when Radix asks to close, and falls back to hover once focus leaves', () => {
    const tooltip = mount(true)
    tooltip.hover(false)
    expect(tooltip.open).toBe(true)
    tooltip.hover(true)
    tooltip.focus(false)
    expect(tooltip.open).toBe(true)
    tooltip.hover(false)
    expect(tooltip.open).toBe(false)
  })

  it('closes on Escape while its button keeps keyboard focus, and stays closed until focus leaves (WCAG 1.4.13)', () => {
    const tooltip = mount(true)
    expect(tooltip.open).toBe(true)
    tooltip.escape()
    expect(tooltip.open).toBe(false)
    tooltip.focus(false)
    expect(tooltip.open).toBe(false)
    tooltip.focus(true)
    expect(tooltip.open).toBe(true)
  })

  it('still opens on hover after Escape dismissed the focus tooltip', () => {
    const tooltip = mount(true)
    tooltip.escape()
    tooltip.hover(true)
    expect(tooltip.open).toBe(true)
  })
})

describe('HoverFocusTooltip trigger', () => {
  const trigger = (focused: boolean) => {
    stand.state.active = true
    stand.state.cursor = 0
    const root = HoverFocusTooltip({ tooltip: TEXT, focused, children: 'glyph' }) as ReactElement<RootProps>
    return Children.toArray(root.props.children).filter(isValidElement)[0] as ReactElement<{ children: ReactElement<{ 'aria-hidden'?: string; tabIndex?: number }> }>
  }
  const html = (focused: boolean) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(HoverFocusTooltip, { tooltip: TEXT, focused, className: 'flex shrink-0', children: 'glyph' })))

  it('is a decorative span a screen reader skips and the tab order does not reach', () => {
    const tag = /<span[^>]*>glyph<\/span>/.exec(html(false))?.[0] ?? ''
    expect(tag).toContain('aria-hidden="true"')
    expect(tag).toContain('class="flex shrink-0"')
    expect(tag).not.toMatch(/tabindex/i)
    expect(html(false)).not.toContain('<button')
  })

  it('stays out of the tab order and hidden while the tooltip is open, and does not point a description at hidden content', () => {
    stand.state.active = false
    const open = html(true)
    expect(open).toContain('data-state="instant-open"')
    expect(open).toContain('aria-hidden="true"')
    expect(open).not.toMatch(/tabindex/i)
    expect(open).not.toContain('aria-describedby')
  })

  it('draws no tooltip text in the page while closed', () => {
    expect(html(false)).not.toContain(TEXT)
  })

  it('hands Radix a span, never a focusable element of its own', () => {
    const child = trigger(false).props.children
    expect(child.type).toBe('span')
    expect(child.props['aria-hidden']).toBe('true')
    expect(child.props.tabIndex).toBeUndefined()
  })
})
