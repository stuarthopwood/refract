// No jsdom: `useState`, `useRef` and `useLayoutEffect` run against a small slot store while the component runs as a plain function,
// with the measured element swapped in for the DOM node, so the focus wiring is exercised without a renderer.
import type * as React from 'react'
import { Children, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type EffectCell = { deps?: readonly unknown[] }
  const state = { slots: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, pending: [] as (() => void)[] }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useState: <S>(initial: S) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: S) => void (cell.value = next)] as const
    },
    useRef: <T>(initial: T) =>
      slot(() => {
        const cell = { current: initial as unknown }
        state.refs.push(cell)
        return cell
      }),
    useLayoutEffect: (effect: () => void, deps: readonly unknown[]) => {
      const cell = slot((): EffectCell => ({}))
      if (cell.deps?.length === deps.length && cell.deps.every((dep, i) => Object.is(dep, deps[i]))) return
      cell.deps = deps
      state.pending.push(effect)
    }
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef,
  useLayoutEffect: stand.useLayoutEffect
}))

import { TruncatedText, useFocusTooltipOwner } from './TruncatedText'

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.refs.length = 0
  stand.state.pending.length = 0
})

interface MountOptions {
  scrollWidth: number
  clientWidth: number
  alwaysTooltip?: boolean
  tooltipFooter?: string
}

function mount({ scrollWidth, clientWidth, alwaysTooltip, tooltipFooter }: MountOptions) {
  const onFocusOpenChange = vi.fn<(open: boolean) => void>()
  let tree!: ReactElement<{ open: boolean; onOpenChange(open: boolean): void; children: ReactNode }>
  const render = (focused: boolean) => {
    stand.state.cursor = 0
    tree = TruncatedText({ tooltip: 'full name', focused, alwaysTooltip, tooltipFooter, onFocusOpenChange, children: 'name' }) as typeof tree
  }
  const pass = (focused: boolean) => {
    render(focused)
    stand.state.refs[0]!.current = { scrollWidth, clientWidth }
    for (const run of stand.state.pending.splice(0)) run()
    // A state change from an effect shows on the next pass.
    render(focused)
  }
  return {
    focus: pass,
    // Radix asks to close on Escape; focus stays where it was.
    escape() {
      tree.props.onOpenChange(false)
      render(true)
    },
    get open() {
      return tree.props.open
    },
    get contentHtml() {
      const content = Children.toArray(tree.props.children).filter(isValidElement)[1] as ReactElement<{ children: ReactNode }>
      return renderToStaticMarkup(createElement(Fragment, null, content.props.children))
    },
    get reports() {
      return onFocusOpenChange.mock.calls.map(([open]) => open)
    },
    get lastReport() {
      return onFocusOpenChange.mock.lastCall?.[0]
    }
  }
}

describe('TruncatedText focus report', () => {
  it('reports that the focus tooltip opened when the focused text is cut off', () => {
    const text = mount({ scrollWidth: 300, clientWidth: 120 })
    text.focus(true)
    expect(text.open).toBe(true)
    expect(text.lastReport).toBe(true)
  })

  it('reports no focus tooltip when the focused text fits, so a sibling tooltip can take the focus', () => {
    const text = mount({ scrollWidth: 120, clientWidth: 120 })
    text.focus(true)
    expect(text.open).toBe(false)
    expect(text.lastReport).toBe(false)
  })

  it('reports no focus tooltip once focus leaves, even for cut-off text', () => {
    const text = mount({ scrollWidth: 300, clientWidth: 120 })
    text.focus(true)
    text.focus(false)
    expect(text.open).toBe(false)
    expect(text.lastReport).toBe(false)
  })

  it('opens and reports an always-on tooltip for focused text that fits, since it says more than the text does', () => {
    const text = mount({ scrollWidth: 120, clientWidth: 120, alwaysTooltip: true })
    text.focus(true)
    expect(text.open).toBe(true)
    expect(text.lastReport).toBe(true)
  })

  it('closes on Escape but keeps the focus claim, so the sibling glyph tooltip stays closed', () => {
    const text = mount({ scrollWidth: 300, clientWidth: 120 })
    text.focus(true)
    text.escape()
    expect(text.open).toBe(false)
    expect(text.reports).toEqual([true])
  })

  it('shows the footer as an extra line in the tooltip content, after the full text', () => {
    const text = mount({ scrollWidth: 300, clientWidth: 120, tooltipFooter: 'Runs in the background (async task)' })
    text.focus(true)
    expect(text.contentHtml).toMatch(/^<span class="flex flex-col">full name<span class="(?![^"]*opacity)[^"]*">Runs in the background \(async task\)<\/span><\/span>$/)
  })

  it('shows no footer line when none is given', () => {
    const text = mount({ scrollWidth: 300, clientWidth: 120 })
    text.focus(true)
    expect(text.contentHtml).toBe('full name')
  })
})

describe('useFocusTooltipOwner', () => {
  const render = (focused: boolean) => {
    stand.state.cursor = 0
    return useFocusTooltipOwner(focused)
  }

  it('gives the focus tooltip to the glyph while the name has not claimed it', () => {
    expect(render(false).glyphFocused).toBe(false)
    expect(render(true).glyphFocused).toBe(true)
  })

  it('keeps the glyph tooltip closed on focus while the name tooltip is open, so only one opens', () => {
    render(true).onNameFocusOpenChange(true)
    expect(render(true).glyphFocused).toBe(false)
  })

  it('hands the focus tooltip back to the glyph when the name releases it', () => {
    render(true).onNameFocusOpenChange(true)
    render(true).onNameFocusOpenChange(false)
    expect(render(true).glyphFocused).toBe(true)
  })
})
